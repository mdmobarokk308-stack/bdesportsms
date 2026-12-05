import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
  StagedPersistenceEngine,
  SequentialPersistenceQueue,
  FileSystem,
} from './stagedPersistence';
import {
  PersistenceRecoveryJournal,
  CommitStatus,
  AnalyzeRecoveryOptions,
  RecoveryDecision,
  JournalRecoveryState,
} from './persistenceRecoveryJournal';
import { atomicWriteFileSync, cleanDanglingTempFiles, sha256Hex } from './dbPersistence';

export enum AdapterState {
  UNINITIALIZED = 'UNINITIALIZED',
  READY = 'READY',
  DRAINING = 'DRAINING',
  SHUTDOWN = 'SHUTDOWN',
  DIVERGED = 'DIVERGED',
}

export class PersistenceStartupError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'PersistenceStartupError';
  }
}

export interface AdapterInitializationResult {
  recovered: boolean;
  action: string;
  diverged: boolean;
  message?: string;
  data?: any;
  recoveredFrom?: 'primary' | 'backup';
  journalRecovery?: JournalRecoveryState;
}

interface ParsedFileStatus {
  exists: boolean;
  isRegularFile: boolean;
  readable: boolean;
  valid: boolean;
  rawContent: string | null;
  checksum: string | null;
  parsed: any;
  error?: string;
}

export class StagedPersistenceAdapter {
  private engine: StagedPersistenceEngine;
  private queue: SequentialPersistenceQueue;
  private journal: PersistenceRecoveryJournal;
  private state: AdapterState = AdapterState.UNINITIALIZED;
  private diverged = false;
  private initialized = false;
  private activeCommitId: string | null = null;

  constructor(
    private primaryPath: string,
    private backupPath: string,
    private journalDir: string,
    private validateSchema?: (data: any) => { valid: boolean; error?: string },
    private options?: {
      maxCapacity?: number;
      compensateOnBackupFailure?: boolean;
      strictCorruptJournal?: boolean;
      checkFileParityWhenNoJournal?: boolean;
      injectedFs?: FileSystem;
      quarantineDir?: string;
      onCommitSuccess?: (data: any, content: string, checksum: string) => Promise<void> | void;
    }
  ) {
    const validFn = typeof validateSchema === 'function' ? validateSchema : undefined;
    this.journal = new PersistenceRecoveryJournal(journalDir);

    this.engine = new StagedPersistenceEngine(
      primaryPath,
      backupPath,
      validFn,
      options?.injectedFs,
      {
        compensateOnBackupFailure: options?.compensateOnBackupFailure,
        onBeforePrimaryWrite: async (_data, content, previousChecksum) => {
          const commitId = `c_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
          const checksum = sha256Hex(content);
          this.activeCommitId = commitId;
          await this.journal.writeIntentWithChecksum(commitId, checksum, previousChecksum);
        },
        onPrimaryCommitted: async () => {
          await this.journal.updateStatus(CommitStatus.PRIMARY_DONE);
        },
        onCompensatingRestored: async () => {
          await this.journal.clear();
        },
        onBackupCommitted: async (data, content) => {
          await this.journal.updateStatus(CommitStatus.BACKUP_DONE);
          await this.journal.clear();
          if (this.options?.onCommitSuccess) {
            try {
              await this.options.onCommitSuccess(data, content, sha256Hex(content));
            } catch (hookErr) {
              console.warn('[PERSISTENCE_MIRROR_WARN] Remote snapshot hook failed:', hookErr);
            }
          }
        },
      }
    );

    this.queue = new SequentialPersistenceQueue(this.engine, {
      maxCapacity: options?.maxCapacity,
    });
  }

  private inspectFileSync(filePath: string): ParsedFileStatus {
    if (!fs.existsSync(filePath)) {
      return {
        exists: false,
        isRegularFile: false,
        readable: false,
        valid: false,
        rawContent: null,
        checksum: null,
        parsed: null,
        error: 'File does not exist',
      };
    }

    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) {
        return {
          exists: true,
          isRegularFile: false,
          readable: false,
          valid: false,
          rawContent: null,
          checksum: null,
          parsed: null,
          error: 'Path is not a regular file',
        };
      }
    } catch (err: any) {
      return {
        exists: true,
        isRegularFile: false,
        readable: false,
        valid: false,
        rawContent: null,
        checksum: null,
        parsed: null,
        error: err?.message || 'Unable to stat file',
      };
    }

    let raw: string;
    try {
      raw = fs.readFileSync(filePath, 'utf-8');
    } catch (err: any) {
      return {
        exists: true,
        isRegularFile: true,
        readable: false,
        valid: false,
        rawContent: null,
        checksum: null,
        parsed: null,
        error: err?.message || 'Unable to read file',
      };
    }

    const checksum = sha256Hex(raw);
    if (!raw.trim()) {
      return {
        exists: true,
        isRegularFile: true,
        readable: true,
        valid: false,
        rawContent: raw,
        checksum,
        parsed: null,
        error: 'File is empty',
      };
    }

    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch (err: any) {
      return {
        exists: true,
        isRegularFile: true,
        readable: true,
        valid: false,
        rawContent: raw,
        checksum,
        parsed: null,
        error: `JSON parse error: ${err?.message || 'invalid JSON'}`,
      };
    }

    if (typeof this.validateSchema === 'function') {
      const check = this.validateSchema(parsed);
      if (!check.valid) {
        return {
          exists: true,
          isRegularFile: true,
          readable: true,
          valid: false,
          rawContent: raw,
          checksum,
          parsed: null,
          error: check.error || 'Schema validation failed',
        };
      }
    } else if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        exists: true,
        isRegularFile: true,
        readable: true,
        valid: false,
        rawContent: raw,
        checksum,
        parsed: null,
        error: 'Root payload must be an object',
      };
    }

    return {
      exists: true,
      isRegularFile: true,
      readable: true,
      valid: true,
      rawContent: raw,
      checksum,
      parsed,
    };
  }

  private getQuarantineDir(): string {
    return this.options?.quarantineDir || path.dirname(this.primaryPath);
  }

  private quarantineFileSync(sourcePath: string, label: 'primary' | 'backup' | 'journal'): string {
    const qDir = this.getQuarantineDir();
    try {
      if (!fs.existsSync(qDir)) {
        fs.mkdirSync(qDir, { recursive: true });
      }
      const rand = crypto.randomBytes(3).toString('hex');
      const qName = `quarantine_${label}_${Date.now()}_${rand}.bak`;
      const qPath = path.join(qDir, qName);
      const raw = fs.existsSync(sourcePath) ? fs.readFileSync(sourcePath) : Buffer.from('');
      const fd = fs.openSync(qPath, 'wx', 0o600);
      try {
        fs.writeSync(fd, raw);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      return qPath;
    } catch (err: any) {
      throw new PersistenceStartupError(
        'QUARANTINE_FAILED',
        `Failed to quarantine corrupt ${label} file (${sourcePath}) into ${qDir}: ${err?.message || String(err)}`
      );
    }
  }

  private verifyAndWriteTargetSync(targetPath: string, sourceRaw: string, expectedChecksum: string): void {
    atomicWriteFileSync(targetPath, sourceRaw);
    const writtenRaw = fs.readFileSync(targetPath, 'utf-8');
    if (sha256Hex(writtenRaw) !== expectedChecksum) {
      throw new PersistenceStartupError(
        'RECOVERY_PARITY_FAILED',
        `Post-recovery SHA-256 verification failed for ${targetPath}.`
      );
    }
  }

  /**
   * Synchronous authoritative startup recovery and parity enforcement.
   * Fails closed on missing DB, divergence without journal, dual corruption,
   * corrupt journal, or quarantine failure — never silently overwrites real data.
   */
  public initializeSync(): AdapterInitializationResult {
    cleanDanglingTempFiles(path.dirname(this.primaryPath));
    if (path.dirname(this.backupPath) !== path.dirname(this.primaryPath)) {
      cleanDanglingTempFiles(path.dirname(this.backupPath));
    }

    const journalPath = this.journal.getJournalPath();
    const journalExists = fs.existsSync(journalPath);
    const strictJournal = this.options?.strictCorruptJournal ?? true;

    if (journalExists && this.journal.isJournalCorruptSync() && strictJournal) {
      this.diverged = true;
      this.state = AdapterState.DIVERGED;
      throw new PersistenceStartupError(
        'CORRUPT_RECOVERY_JOURNAL',
        `Corrupt or malformed persistence recovery journal at ${journalPath}. Fail-closed halt.`
      );
    }

    const journalEntry = this.journal.readJournalSync();
    const primaryStatus = this.inspectFileSync(this.primaryPath);
    const backupStatus = this.inspectFileSync(this.backupPath);

    // Case 0: Both database files missing completely
    if (!primaryStatus.exists && !backupStatus.exists) {
      throw new PersistenceStartupError(
        'BOTH_DB_FILES_MISSING',
        `Both primary (${this.primaryPath}) and backup (${this.backupPath}) database files are missing. Fail-closed halt.`
      );
    }

    // Case 1: Active recovery journal present -> apply deterministic journal decision first
    if (journalEntry) {
      const decision = this.journal.analyzeRecoverySync(this.primaryPath, this.backupPath, {
        strictCorruptJournal: strictJournal,
        checkFileParityWhenNoJournal: false,
      });

      if (decision.action === 'REPAIR_BACKUP') {
        if (!primaryStatus.valid || primaryStatus.rawContent === null || !primaryStatus.checksum) {
          throw new PersistenceStartupError(
            'UNRESOLVED_RECOVERY_JOURNAL',
            `Journal recommended REPAIR_BACKUP, but primary file failed integrity/schema check: ${primaryStatus.error}`
          );
        }
        if (backupStatus.exists) {
          this.quarantineFileSync(this.backupPath, 'backup');
        }
        this.verifyAndWriteTargetSync(this.backupPath, primaryStatus.rawContent, primaryStatus.checksum);
        this.journal.clearSync();
        this.initialized = true;
        this.state = AdapterState.READY;
        return {
          recovered: true,
          action: decision.action,
          diverged: false,
          data: primaryStatus.parsed,
          recoveredFrom: 'primary',
          journalRecovery: decision.recoveryState || 'RECOVER_FROM_PRIMARY',
        };
      }

      if (decision.action === 'REPAIR_PRIMARY') {
        if (!backupStatus.valid || backupStatus.rawContent === null || !backupStatus.checksum) {
          throw new PersistenceStartupError(
            'UNRESOLVED_RECOVERY_JOURNAL',
            `Journal recommended REPAIR_PRIMARY, but backup file failed integrity/schema check: ${backupStatus.error}`
          );
        }
        if (primaryStatus.exists) {
          this.quarantineFileSync(this.primaryPath, 'primary');
        }
        this.verifyAndWriteTargetSync(this.primaryPath, backupStatus.rawContent, backupStatus.checksum);
        this.journal.clearSync();
        this.initialized = true;
        this.state = AdapterState.READY;
        return {
          recovered: true,
          action: decision.action,
          diverged: false,
          data: backupStatus.parsed,
          recoveredFrom: 'backup',
          journalRecovery: decision.recoveryState || 'ROLLBACK_TO_BACKUP',
        };
      }

      if (decision.action === 'AMBIGUOUS_ERROR') {
        this.diverged = true;
        this.state = AdapterState.DIVERGED;
        throw new PersistenceStartupError(
          'UNRESOLVED_RECOVERY_JOURNAL',
          decision.reason
        );
      }

      // Journal matched both valid files on disk -> clear stale journal & proceed cleanly
      if (primaryStatus.valid && backupStatus.valid && primaryStatus.checksum === backupStatus.checksum) {
        this.journal.clearSync();
        this.initialized = true;
        this.state = AdapterState.READY;
        return {
          recovered: false,
          action: 'NONE',
          diverged: false,
          data: primaryStatus.parsed,
          recoveredFrom: 'primary',
          journalRecovery: 'NONE',
        };
      }
    }

    // Case 2: No active journal (or cleared after matching) — inspect primary & backup states carefully
    if (primaryStatus.valid && backupStatus.valid) {
      if (primaryStatus.checksum === backupStatus.checksum) {
        // Healthy parity -> zero disk writes!
        this.initialized = true;
        this.state = AdapterState.READY;
        return {
          recovered: false,
          action: 'NONE',
          diverged: false,
          data: primaryStatus.parsed,
          recoveredFrom: 'primary',
          journalRecovery: 'NONE',
        };
      }

      if (this.options?.checkFileParityWhenNoJournal ?? true) {
        this.diverged = true;
        this.state = AdapterState.DIVERGED;
        throw new PersistenceStartupError(
          'DATA_DIVERGENCE_MISMATCH',
          `Primary (${this.primaryPath}) and backup (${this.backupPath}) contain different valid data without an active recovery journal. Fail-closed halt.`
        );
      }

      this.initialized = true;
      this.state = AdapterState.READY;
      return {
        recovered: false,
        action: 'NONE',
        diverged: true,
        data: primaryStatus.parsed,
        recoveredFrom: 'primary',
        journalRecovery: 'NONE',
      };
    }

    // Case 3: Both exist and both are corrupt
    if (primaryStatus.exists && !primaryStatus.valid && backupStatus.exists && !backupStatus.valid) {
      this.quarantineFileSync(this.primaryPath, 'primary');
      this.quarantineFileSync(this.backupPath, 'backup');
      this.diverged = true;
      this.state = AdapterState.DIVERGED;
      throw new PersistenceStartupError(
        'BOTH_FILES_CORRUPT',
        `Both primary and backup database files are corrupt (Primary: ${primaryStatus.error}; Backup: ${backupStatus.error}). Both quarantined.`
      );
    }

    // Case 4: Primary valid, backup corrupt -> Quarantine corrupt backup and heal from primary
    if (primaryStatus.valid && primaryStatus.rawContent !== null && primaryStatus.checksum && backupStatus.exists && !backupStatus.valid) {
      this.quarantineFileSync(this.backupPath, 'backup');
      this.verifyAndWriteTargetSync(this.backupPath, primaryStatus.rawContent, primaryStatus.checksum);
      this.initialized = true;
      this.state = AdapterState.READY;
      return {
        recovered: true,
        action: 'REPAIR_BACKUP',
        diverged: false,
        data: primaryStatus.parsed,
        recoveredFrom: 'primary',
        journalRecovery: 'NONE',
      };
    }

    // Case 5: Primary corrupt, backup valid -> Quarantine corrupt primary FIRST and restore from backup
    if (primaryStatus.exists && !primaryStatus.valid && backupStatus.valid && backupStatus.rawContent !== null && backupStatus.checksum) {
      this.quarantineFileSync(this.primaryPath, 'primary');
      this.verifyAndWriteTargetSync(this.primaryPath, backupStatus.rawContent, backupStatus.checksum);
      this.initialized = true;
      this.state = AdapterState.READY;
      return {
        recovered: true,
        action: 'REPAIR_PRIMARY',
        diverged: false,
        data: backupStatus.parsed,
        recoveredFrom: 'backup',
        journalRecovery: 'NONE',
      };
    }

    // Case 6: Primary valid, backup missing -> Replicate backup from primary
    if (primaryStatus.valid && primaryStatus.rawContent !== null && primaryStatus.checksum && !backupStatus.exists) {
      this.verifyAndWriteTargetSync(this.backupPath, primaryStatus.rawContent, primaryStatus.checksum);
      this.initialized = true;
      this.state = AdapterState.READY;
      return {
        recovered: true,
        action: 'REPAIR_BACKUP',
        diverged: false,
        data: primaryStatus.parsed,
        recoveredFrom: 'primary',
        journalRecovery: 'NONE',
      };
    }

    // Case 7: Primary missing, backup valid -> Restore primary from backup
    if (!primaryStatus.exists && backupStatus.valid && backupStatus.rawContent !== null && backupStatus.checksum) {
      this.verifyAndWriteTargetSync(this.primaryPath, backupStatus.rawContent, backupStatus.checksum);
      this.initialized = true;
      this.state = AdapterState.READY;
      return {
        recovered: true,
        action: 'REPAIR_PRIMARY',
        diverged: false,
        data: backupStatus.parsed,
        recoveredFrom: 'backup',
        journalRecovery: 'NONE',
      };
    }

    // Case 8: Primary corrupt, backup missing
    if (primaryStatus.exists && !primaryStatus.valid && !backupStatus.exists) {
      this.quarantineFileSync(this.primaryPath, 'primary');
      throw new PersistenceStartupError(
        'CORRUPT_PRIMARY_BACKUP_MISSING',
        `Primary database is corrupt (${primaryStatus.error}) and backup file is missing.`
      );
    }

    // Case 9: Primary missing, backup corrupt
    if (!primaryStatus.exists && backupStatus.exists && !backupStatus.valid) {
      this.quarantineFileSync(this.backupPath, 'backup');
      throw new PersistenceStartupError(
        'PRIMARY_MISSING_CORRUPT_BACKUP',
        `Primary database is missing and backup file is corrupt (${backupStatus.error}).`
      );
    }

    throw new PersistenceStartupError(
      'UNEXPECTED_RECOVERY_STATE',
      'Unexpected database startup state encountered.'
    );
  }

  public async initialize(): Promise<AdapterInitializationResult> {
    return this.initializeSync();
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  public closeEnqueue(): void {
    this.queue.closeEnqueue();
    this.state = AdapterState.DRAINING;
  }

  public async commit(data: any): Promise<{ commitId: string }> {
    if (this.diverged) {
      throw new Error(
        'PERSISTENCE_DIVERGENCE_HALT: Persistence halted due to primary/backup divergence.'
      );
    }

    try {
      await this.queue.enqueue(data);
      const commitId = this.activeCommitId || `c_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      return { commitId };
    } catch (err: any) {
      if (err?.diverged || this.queue.isDiverged()) {
        this.diverged = true;
        this.state = AdapterState.DIVERGED;
      }
      throw err;
    }
  }

  public async getRecoveryStatus(options?: AnalyzeRecoveryOptions): Promise<RecoveryDecision> {
    return await this.journal.analyzeRecovery(this.primaryPath, this.backupPath, options);
  }

  public isDiverged(): boolean {
    return this.diverged || this.queue.isDiverged();
  }

  public getState(): AdapterState {
    return this.state;
  }

  public async drain(): Promise<void> {
    await this.queue.drain();
  }

  public async shutdown(): Promise<void> {
    this.closeEnqueue();
    await this.drain();
    this.state = AdapterState.SHUTDOWN;
  }
}
