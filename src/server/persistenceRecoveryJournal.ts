import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { atomicWriteFileSync } from './dbPersistence';

export enum CommitStatus {
  INIT = 'INIT',
  PRIMARY_DONE = 'PRIMARY_DONE',
  BACKUP_DONE = 'BACKUP_DONE',
  COMPLETED = 'COMPLETED',
}

export type JournalRecoveryState =
  | 'NONE'
  | 'RECOVER_FROM_PRIMARY'
  | 'ROLLBACK_TO_BACKUP'
  | 'UNRESOLVED'
  | 'CORRUPT'
  | 'INCOMPLETE'
  | 'DIVERGENCE';

export interface JournalEntry {
  commitId: string;
  checksum: string;
  previousChecksum?: string | null;
  timestamp: number;
  status: CommitStatus;
}

export interface RecoveryDecision {
  action: 'NONE' | 'REPAIR_BACKUP' | 'REPAIR_PRIMARY' | 'AMBIGUOUS_ERROR';
  recoveryState?: JournalRecoveryState;
  reason: string;
  recommendedData?: 'primary' | 'backup';
}

export interface AnalyzeRecoveryOptions {
  strictCorruptJournal?: boolean;
  checkFileParityWhenNoJournal?: boolean;
}

/**
 * PersistenceRecoveryJournal:
 * Records the intent and progress of a staged commit to enable safe crash recovery.
 */
export class PersistenceRecoveryJournal {
  private journalPath: string;

  constructor(private directory: string) {
    this.journalPath = path.join(directory, '.persistence_journal.json');
  }

  public getJournalPath(): string {
    return this.journalPath;
  }

  /**
   * Records the start of a commit operation by hashing the data payload.
   */
  public async writeIntent(commitId: string, data: any, previousChecksum?: string | null): Promise<void> {
    const checksum = this.calculateChecksum(data);
    await this.writeIntentWithChecksum(commitId, checksum, previousChecksum);
  }

  /**
   * Records the start of a commit operation with an already computed SHA-256 hex checksum.
   */
  public async writeIntentWithChecksum(
    commitId: string,
    checksum: string,
    previousChecksum?: string | null
  ): Promise<void> {
    const entry: JournalEntry = {
      commitId,
      checksum,
      ...(previousChecksum !== undefined ? { previousChecksum } : {}),
      timestamp: Date.now(),
      status: CommitStatus.INIT,
    };
    await this.saveJournal(entry);
  }

  public writeIntentSync(commitId: string, data: any, previousChecksum?: string | null): void {
    const checksum = this.calculateChecksum(data);
    const entry: JournalEntry = {
      commitId,
      checksum,
      ...(previousChecksum !== undefined ? { previousChecksum } : {}),
      timestamp: Date.now(),
      status: CommitStatus.INIT,
    };
    this.saveJournalSync(entry);
  }

  /**
   * Updates the status of the current commit in the journal.
   */
  public async updateStatus(status: CommitStatus): Promise<void> {
    const entry = await this.readJournal();
    if (!entry) {
      throw new Error('No active journal entry found to update.');
    }
    entry.status = status;
    await this.saveJournal(entry);
  }

  public updateStatusSync(status: CommitStatus): void {
    const entry = this.readJournalSync();
    if (!entry) {
      throw new Error('No active journal entry found to update.');
    }
    entry.status = status;
    this.saveJournalSync(entry);
  }

  /**
   * Clears the journal after a successful operation.
   * Throws if the journal file still exists and cannot be removed.
   */
  public async clear(): Promise<void> {
    try {
      if (fs.existsSync(this.journalPath)) {
        await fs.promises.unlink(this.journalPath);
      }
    } catch (err) {
      if (fs.existsSync(this.journalPath)) {
        throw new Error(
          `JOURNAL_CLEAR_FAILED: Unable to remove persistence journal at ${this.journalPath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  public clearSync(): void {
    try {
      if (fs.existsSync(this.journalPath)) {
        fs.unlinkSync(this.journalPath);
      }
    } catch (err) {
      if (fs.existsSync(this.journalPath)) {
        throw new Error(
          `JOURNAL_CLEAR_FAILED: Unable to remove persistence journal at ${this.journalPath}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  /**
   * Checks whether a journal file exists on disk but is corrupt or malformed.
   */
  public async isJournalCorrupt(): Promise<boolean> {
    return this.isJournalCorruptSync();
  }

  public isJournalCorruptSync(): boolean {
    try {
      if (!fs.existsSync(this.journalPath)) return false;
      const stat = fs.statSync(this.journalPath);
      if (!stat.isFile()) return true;
      const content = fs.readFileSync(this.journalPath, 'utf-8');
      const parsed = JSON.parse(content);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.commitId !== 'string' ||
        !parsed.commitId.trim() ||
        typeof parsed.checksum !== 'string' ||
        !parsed.checksum.trim() ||
        !Object.values(CommitStatus).includes(parsed.status) ||
        (parsed.previousChecksum !== undefined &&
          parsed.previousChecksum !== null &&
          typeof parsed.previousChecksum !== 'string')
      ) {
        return true;
      }
      return false;
    } catch {
      return true;
    }
  }

  /**
   * Analyzes the state of the journal and database files to decide on a recovery action.
   */
  public async analyzeRecovery(
    primaryPath: string,
    backupPath: string,
    options?: AnalyzeRecoveryOptions
  ): Promise<RecoveryDecision> {
    return this.analyzeRecoverySync(primaryPath, backupPath, options);
  }

  public analyzeRecoverySync(
    primaryPath: string,
    backupPath: string,
    options?: AnalyzeRecoveryOptions
  ): RecoveryDecision {
    const journalExists = fs.existsSync(this.journalPath);
    const entry = this.readJournalSync();

    if (journalExists && !entry && (options?.strictCorruptJournal ?? true)) {
      return {
        action: 'AMBIGUOUS_ERROR',
        recoveryState: 'CORRUPT',
        reason: 'Corrupt or malformed persistence recovery journal detected on disk. Manual intervention required.',
      };
    }

    const primaryExists = fs.existsSync(primaryPath) && this.isRegularFile(primaryPath);
    const backupExists = fs.existsSync(backupPath) && this.isRegularFile(backupPath);

    const primaryChecksum = primaryExists ? this.calculateFileChecksum(primaryPath) : null;
    const backupChecksum = backupExists ? this.calculateFileChecksum(backupPath) : null;

    if (!entry) {
      if (options?.checkFileParityWhenNoJournal && primaryExists && backupExists && primaryChecksum !== backupChecksum) {
        return {
          action: 'AMBIGUOUS_ERROR',
          recoveryState: 'DIVERGENCE',
          reason: 'Primary and backup database files diverge on disk with no active recovery journal.',
        };
      }
      return {
        action: 'NONE',
        recoveryState: 'NONE',
        reason: 'No active journal entry found. Assuming normal startup or clean state.',
      };
    }

    const primaryMatches = primaryChecksum !== null && primaryChecksum === entry.checksum;
    const backupMatches = backupChecksum !== null && backupChecksum === entry.checksum;
    const hasPreviousChecksum = typeof entry.previousChecksum === 'string' && entry.previousChecksum.length > 0;
    const backupMatchesPrevious =
      hasPreviousChecksum && backupChecksum !== null && backupChecksum === entry.previousChecksum;

    // 1. Fully Completed according to Journal
    if (entry.status === CommitStatus.COMPLETED) {
      if (primaryMatches && backupMatches) {
        return {
          action: 'NONE',
          recoveryState: 'NONE',
          reason: 'Journal marks completion and both files match checksum.',
        };
      }
      if (primaryMatches && !backupMatches) {
        return {
          action: 'REPAIR_BACKUP',
          recoveryState: 'RECOVER_FROM_PRIMARY',
          reason: 'Journal marks completion, Primary is valid and matches checksum, Backup needs sync.',
          recommendedData: 'primary',
        };
      }
      if (!primaryMatches && backupMatches) {
        return {
          action: 'REPAIR_PRIMARY',
          recoveryState: 'ROLLBACK_TO_BACKUP',
          reason: 'Journal marks completion, Backup is valid and matches checksum, Primary needs sync.',
          recommendedData: 'backup',
        };
      }
    }

    // 2. Primary succeeded (PRIMARY_DONE or BACKUP_DONE)
    if (entry.status === CommitStatus.PRIMARY_DONE || entry.status === CommitStatus.BACKUP_DONE) {
      if (primaryMatches && backupMatches) {
        return {
          action: 'NONE',
          recoveryState: 'NONE',
          reason: 'Primary and backup both match committed journal checksum.',
        };
      }
      if (primaryMatches) {
        return {
          action: 'REPAIR_BACKUP',
          recoveryState: 'RECOVER_FROM_PRIMARY',
          reason: 'Primary commit was verified as successful in journal/disk. Backup needs sync.',
          recommendedData: 'primary',
        };
      }
      if (!primaryMatches && backupMatches && entry.status === CommitStatus.BACKUP_DONE) {
        return {
          action: 'REPAIR_PRIMARY',
          recoveryState: 'ROLLBACK_TO_BACKUP',
          reason: 'Backup commit was verified as successful in journal/disk. Primary needs sync.',
          recommendedData: 'backup',
        };
      }
    }

    // 3. Init state (Crash before Primary commit finished or right after primary rename)
    if (entry.status === CommitStatus.INIT) {
      if (primaryMatches && backupMatches) {
        return {
          action: 'NONE',
          recoveryState: 'NONE',
          reason: 'Journal was INIT and both files match intent checksum.',
        };
      }
      if (primaryMatches) {
        return {
          action: 'REPAIR_BACKUP',
          recoveryState: 'RECOVER_FROM_PRIMARY',
          reason: 'Journal was INIT but Primary disk state matches new intent. Syncing backup.',
          recommendedData: 'primary',
        };
      }
      if (!primaryMatches && backupMatchesPrevious) {
        return {
          action: 'REPAIR_PRIMARY',
          recoveryState: 'ROLLBACK_TO_BACKUP',
          reason:
            'Journal was interrupted at INIT before primary commit; Backup matches verified previousChecksum. Rolling back primary to backup.',
          recommendedData: 'backup',
        };
      }
    }

    // 4. Ambiguous / Unresolved / Incomplete States -> Fail Closed
    return {
      action: 'AMBIGUOUS_ERROR',
      recoveryState: entry.status === CommitStatus.INIT ? 'INCOMPLETE' : 'UNRESOLVED',
      reason: `Ambiguous recovery state. Status: ${entry.status}, PrimaryMatch: ${primaryMatches}, BackupMatch: ${backupMatches}. Manual intervention required to prevent data loss.`,
    };
  }

  private isRegularFile(filePath: string): boolean {
    try {
      return fs.statSync(filePath).isFile();
    } catch {
      return false;
    }
  }

  public calculateChecksum(data: any): string {
    const content = JSON.stringify(data, null, 2);
    return crypto.createHash('sha256').update(content).digest('hex');
  }

  public calculateFileChecksum(filePath: string): string | null {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return crypto.createHash('sha256').update(content).digest('hex');
    } catch {
      return null;
    }
  }

  private saveJournalSync(entry: JournalEntry): void {
    if (!fs.existsSync(this.directory)) {
      fs.mkdirSync(this.directory, { recursive: true });
    }
    const content = JSON.stringify(entry, null, 2);
    atomicWriteFileSync(this.journalPath, content);
  }

  private async saveJournal(entry: JournalEntry): Promise<void> {
    if (!fs.existsSync(this.directory)) {
      await fs.promises.mkdir(this.directory, { recursive: true });
    }
    const content = JSON.stringify(entry, null, 2);
    const rand = crypto.randomBytes(4).toString('hex');
    const tmpPath = `${this.journalPath}.tmp.${process.pid}.${Date.now()}.${rand}`;
    let handle: fs.promises.FileHandle | null = null;
    try {
      handle = await fs.promises.open(tmpPath, 'wx', 0o600);
      await handle.writeFile(content, 'utf-8');
      await handle.sync();
      await handle.close();
      handle = null;
      await fs.promises.rename(tmpPath, this.journalPath);
    } catch (err) {
      if (handle) {
        try {
          await handle.close();
        } catch {}
      }
      if (fs.existsSync(tmpPath)) {
        try {
          await fs.promises.unlink(tmpPath);
        } catch {}
      }
      throw err;
    }
  }

  public readJournalSync(): JournalEntry | null {
    try {
      if (!fs.existsSync(this.journalPath)) return null;
      const stat = fs.statSync(this.journalPath);
      if (!stat.isFile()) return null;
      const content = fs.readFileSync(this.journalPath, 'utf-8');
      const parsed = JSON.parse(content);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        typeof parsed.commitId !== 'string' ||
        !parsed.commitId.trim() ||
        typeof parsed.checksum !== 'string' ||
        !parsed.checksum.trim() ||
        !Object.values(CommitStatus).includes(parsed.status) ||
        (parsed.previousChecksum !== undefined &&
          parsed.previousChecksum !== null &&
          typeof parsed.previousChecksum !== 'string')
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private async readJournal(): Promise<JournalEntry | null> {
    return this.readJournalSync();
  }
}
