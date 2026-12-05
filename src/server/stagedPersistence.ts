import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export enum PersistenceStage {
  VALIDATION = 'VALIDATION',
  JOURNAL_INTENT = 'JOURNAL_INTENT',
  PRIMARY_WRITE = 'PRIMARY_WRITE',
  PRIMARY_COMMIT = 'PRIMARY_COMMIT',
  BACKUP_WRITE = 'BACKUP_WRITE',
  BACKUP_COMMIT = 'BACKUP_COMMIT',
  DIVERGENCE_HALT = 'DIVERGENCE_HALT',
}

export interface PersistenceErrorInfo {
  stage: PersistenceStage;
  primaryApplied: boolean;
  backupApplied: boolean;
  primaryRestored?: boolean;
  diverged?: boolean;
  message: string;
}

export class PersistenceError extends Error {
  public stage: PersistenceStage;
  public primaryApplied: boolean;
  public backupApplied: boolean;
  public primaryRestored: boolean;
  public diverged: boolean;
  public originalError: any;

  constructor(info: PersistenceErrorInfo, originalError: any) {
    super(`[${info.stage}] ${info.message}`);
    this.name = 'PersistenceError';
    this.stage = info.stage;
    this.primaryApplied = info.primaryApplied;
    this.backupApplied = info.backupApplied;
    this.primaryRestored = Boolean(info.primaryRestored);
    this.diverged = Boolean(info.diverged ?? (info.primaryApplied && !info.backupApplied && !info.primaryRestored));
    this.originalError = originalError;
  }
}

export interface FileSystem {
  writeFile(path: string, data: string, options: { encoding: string; flag?: string }): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  unlink(path: string): Promise<void>;
  mkdir(path: string, options?: { recursive: boolean }): Promise<string | undefined>;
}

export interface StagedEngineOptions {
  compensateOnBackupFailure?: boolean;
  onBeforePrimaryWrite?: (data: any, content: string, previousChecksum: string | null) => Promise<void> | void;
  onPrimaryCommitted?: (data: any, content: string) => Promise<void> | void;
  onBackupCommitted?: (data: any, content: string) => Promise<void> | void;
  onCompensatingRestored?: () => Promise<void> | void;
}

export class StagedPersistenceEngine {
  private fs: FileSystem;
  private isDefaultFs: boolean;
  private isCommitting = false;
  private diverged = false;
  private divergenceError: PersistenceError | null = null;

  constructor(
    private primaryPath: string,
    private backupPath: string,
    private validateSchema?: (data: any) => { valid: boolean; error?: string },
    injectedFs?: FileSystem,
    private options?: StagedEngineOptions
  ) {
    this.isDefaultFs = !injectedFs;
    this.fs = injectedFs || {
      writeFile: async (p, d, o) => {
        const flag = o?.flag || 'wx';
        const handle = await fs.promises.open(p, flag, 0o600);
        try {
          await handle.writeFile(d, { encoding: (o?.encoding || 'utf-8') as BufferEncoding });
          await handle.sync();
        } finally {
          await handle.close();
        }
      },
      rename: async (o, n) => {
        await fs.promises.rename(o, n);
        await this.fsyncDirAsync(path.dirname(n));
      },
      exists: (p) => Promise.resolve(fs.existsSync(p)),
      unlink: (p) => fs.promises.unlink(p),
      mkdir: (p, o) => fs.promises.mkdir(p, o),
    };
  }

  private async fsyncDirAsync(dir: string): Promise<void> {
    try {
      const handle = await fs.promises.open(dir, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (err: any) {
      const code = err?.code;
      if (code !== 'EINVAL' && code !== 'EBADF' && code !== 'EISDIR' && code !== 'EPERM' && code !== 'EACCES') {
        throw err;
      }
    }
  }

  public isDiverged(): boolean {
    return this.diverged;
  }

  public getDivergenceError(): PersistenceError | null {
    return this.divergenceError;
  }

  public markDiverged(err: PersistenceError): void {
    this.diverged = true;
    this.divergenceError = err;
  }

  /**
   * Performs a staged commit of data to primary and backup files.
   * Enforces fail-closed halting if a prior commit left primary and backup diverged.
   */
  public async commit(data: any): Promise<void> {
    if (this.diverged) {
      throw new PersistenceError(
        {
          stage: PersistenceStage.DIVERGENCE_HALT,
          primaryApplied: false,
          backupApplied: false,
          diverged: true,
          message: `PERSISTENCE_DIVERGENCE_HALT: Engine is locked in fail-closed state due to prior primary/backup divergence (${this.divergenceError?.message || 'unknown divergence'}).`,
        },
        this.divergenceError
      );
    }

    if (this.isCommitting) {
      throw new Error('Persistence operation already in progress. Concurrent commits are not allowed.');
    }
    this.isCommitting = true;

    try {
      // 1. Validation
      if (this.validateSchema) {
        const validation = this.validateSchema(data);
        if (!validation.valid) {
          throw new PersistenceError(
            {
              stage: PersistenceStage.VALIDATION,
              primaryApplied: false,
              backupApplied: false,
              message: `Validation failed: ${validation.error}`,
            },
            new Error(validation.error)
          );
        }
      }

      const content = JSON.stringify(data, null, 2);
      const expectedChecksum = crypto.createHash('sha256').update(content).digest('hex');
      const primaryTmp = this.getTmpPath(this.primaryPath);
      const backupTmp = this.getTmpPath(this.backupPath);

      // Capture previous valid backup/primary content + checksum before modifying disk
      let previousSnapshotContent: string | null = null;
      let previousChecksum: string | null = null;
      let hadPreviousFile = false;
      try {
        if (fs.existsSync(this.backupPath) && fs.statSync(this.backupPath).isFile()) {
          const prevBackup = fs.readFileSync(this.backupPath, 'utf-8');
          previousChecksum = crypto.createHash('sha256').update(prevBackup).digest('hex');
        }
      } catch {}

      if (this.options?.compensateOnBackupFailure) {
        try {
          if (fs.existsSync(this.primaryPath) && fs.statSync(this.primaryPath).isFile()) {
            previousSnapshotContent = fs.readFileSync(this.primaryPath, 'utf-8');
            hadPreviousFile = true;
          } else if (fs.existsSync(this.backupPath) && fs.statSync(this.backupPath).isFile()) {
            previousSnapshotContent = fs.readFileSync(this.backupPath, 'utf-8');
            hadPreviousFile = true;
          }
        } catch {
          previousSnapshotContent = null;
          hadPreviousFile = true;
        }
      }

      // 1.5 Optional Journal Intent Write (must succeed before touching primary/backup)
      if (this.options?.onBeforePrimaryWrite) {
        try {
          await this.options.onBeforePrimaryWrite(data, content, previousChecksum);
        } catch (err: any) {
          throw new PersistenceError(
            {
              stage: PersistenceStage.JOURNAL_INTENT,
              primaryApplied: false,
              backupApplied: false,
              diverged: false,
              message: `Failed to record persistence journal intent: ${err instanceof Error ? err.message : String(err)}`,
            },
            err
          );
        }
      }

      // Ensure directories exist
      const dirs = [path.dirname(this.primaryPath), path.dirname(this.backupPath)];
      for (const dir of dirs) {
        if (!(await this.fs.exists(dir))) {
          await this.fs.mkdir(dir, { recursive: true });
        }
      }

      // 2. Primary Write
      try {
        await this.fs.writeFile(primaryTmp, content, { encoding: 'utf-8', flag: 'wx' });
        if (this.isDefaultFs) {
          const check = fs.readFileSync(primaryTmp, 'utf-8');
          if (crypto.createHash('sha256').update(check).digest('hex') !== expectedChecksum) {
            throw new Error('PRIMARY_TMP_CHECKSUM_MISMATCH');
          }
        }
      } catch (err) {
        await this.cleanup(primaryTmp);
        throw new PersistenceError(
          {
            stage: PersistenceStage.PRIMARY_WRITE,
            primaryApplied: false,
            backupApplied: false,
            message: `Failed to write to primary temp file: ${err instanceof Error ? err.message : String(err)}`,
          },
          err
        );
      }

      // 3. Primary Commit
      try {
        await this.fs.rename(primaryTmp, this.primaryPath);
      } catch (err: any) {
        await this.cleanup(primaryTmp);
        if (err instanceof PersistenceError && err.primaryApplied) {
          this.markDiverged(err);
          throw err;
        }
        throw new PersistenceError(
          {
            stage: PersistenceStage.PRIMARY_COMMIT,
            primaryApplied: false,
            backupApplied: false,
            message: `Failed to rename primary temp file to target: ${err instanceof Error ? err.message : String(err)}`,
          },
          err
        );
      }

      if (this.options?.onPrimaryCommitted) {
        try {
          await this.options.onPrimaryCommitted(data, content);
        } catch {
          // Best effort journal stage update; do not abort after primary rename
        }
      }

      // 4. Backup Write
      try {
        await this.fs.writeFile(backupTmp, content, { encoding: 'utf-8', flag: 'wx' });
        if (this.isDefaultFs) {
          const check = fs.readFileSync(backupTmp, 'utf-8');
          if (crypto.createHash('sha256').update(check).digest('hex') !== expectedChecksum) {
            throw new Error('BACKUP_TMP_CHECKSUM_MISMATCH');
          }
        }
      } catch (err) {
        await this.cleanup(backupTmp);
        const restored = await this.tryCompensatingRestore(previousSnapshotContent, hadPreviousFile);
        if (restored && this.options?.onCompensatingRestored) {
          try {
            await this.options.onCompensatingRestored();
          } catch {}
        }
        const pErr = new PersistenceError(
          {
            stage: PersistenceStage.BACKUP_WRITE,
            primaryApplied: !restored,
            backupApplied: false,
            primaryRestored: restored,
            diverged: !restored,
            message: restored
              ? `BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED: Backup temp write failed (${err instanceof Error ? err.message : String(err)}); primary safely restored to previous state.`
              : `CRITICAL_PERSISTENCE_DIVERGENCE: Primary succeeded, but failed to write to backup temp file: ${err instanceof Error ? err.message : String(err)}`,
          },
          err
        );
        if (!restored) {
          this.markDiverged(pErr);
        }
        throw pErr;
      }

      // 5. Backup Commit
      try {
        await this.fs.rename(backupTmp, this.backupPath);
      } catch (err) {
        await this.cleanup(backupTmp);
        const restored = await this.tryCompensatingRestore(previousSnapshotContent, hadPreviousFile);
        if (restored && this.options?.onCompensatingRestored) {
          try {
            await this.options.onCompensatingRestored();
          } catch {}
        }
        const pErr = new PersistenceError(
          {
            stage: PersistenceStage.BACKUP_COMMIT,
            primaryApplied: !restored,
            backupApplied: false,
            primaryRestored: restored,
            diverged: !restored,
            message: restored
              ? `BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED: Backup rename failed (${err instanceof Error ? err.message : String(err)}); primary safely restored to previous state.`
              : `CRITICAL_PERSISTENCE_DIVERGENCE: Primary succeeded, but failed to rename backup temp file to target: ${err instanceof Error ? err.message : String(err)}`,
          },
          err
        );
        if (!restored) {
          this.markDiverged(pErr);
        }
        throw pErr;
      }

      if (this.options?.onBackupCommitted) {
        await this.options.onBackupCommitted(data, content);
      }
    } finally {
      this.isCommitting = false;
    }
  }

  private async tryCompensatingRestore(previousContent: string | null, hadPreviousFile: boolean = true): Promise<boolean> {
    if (!this.options?.compensateOnBackupFailure) {
      return false;
    }
    if (!hadPreviousFile && previousContent === null) {
      try {
        if (await this.fs.exists(this.primaryPath)) {
          await this.fs.unlink(this.primaryPath);
        }
        return true;
      } catch {
        return false;
      }
    }
    if (previousContent === null) {
      return false;
    }
    const dir = path.dirname(this.primaryPath);
    const base = path.basename(this.primaryPath);
    const rand = crypto.randomBytes(4).toString('hex');
    const restoreTmp = path.join(dir, `.${base}.restore.${process.pid}.${Date.now()}.${rand}`);
    try {
      await this.fs.writeFile(restoreTmp, previousContent, { encoding: 'utf-8', flag: 'wx' });
      await this.fs.rename(restoreTmp, this.primaryPath);
      return true;
    } catch {
      await this.cleanup(restoreTmp);
      return false;
    }
  }

  private getTmpPath(targetPath: string): string {
    const dir = path.dirname(targetPath);
    const base = path.basename(targetPath);
    const rand = crypto.randomBytes(4).toString('hex');
    return path.join(dir, `.${base}.staged.${process.pid}.${Date.now()}.${rand}`);
  }

  private async cleanup(tmpPath: string): Promise<void> {
    try {
      if (await this.fs.exists(tmpPath)) {
        await this.fs.unlink(tmpPath);
      }
    } catch {
      // Silent cleanup failure
    }
  }
}

export interface QueueRequest {
  data: any;
  resolve: () => void;
  reject: (err: any) => void;
}

/**
 * SequentialPersistenceQueue:
 * Ensures that multiple commit requests are executed one after another.
 * Snapshots data at the time of the call to prevent issues with subsequent mutations.
 * Implements backpressure via a configurable capacity limit.
 */
export class SequentialPersistenceQueue {
  private queue: QueueRequest[] = [];
  private isProcessing = false;
  private activeRequest: QueueRequest | null = null;
  private maxCapacity: number;
  private isShutdown = false;
  private isDivergedState = false;
  private divergenceReason: string | null = null;
  private drainPromise: Promise<void> | null = null;

  constructor(private engine: StagedPersistenceEngine, options?: { maxCapacity?: number }) {
    this.maxCapacity = options?.maxCapacity || 100;
    if (this.maxCapacity <= 0) this.maxCapacity = 100;
  }

  public isDiverged(): boolean {
    if (this.isDivergedState) return true;
    if (typeof (this.engine as any)?.isDiverged === 'function') {
      return Boolean((this.engine as any).isDiverged());
    }
    return false;
  }

  public isEnqueueClosed(): boolean {
    return this.isShutdown;
  }

  public closeEnqueue(): void {
    this.isShutdown = true;
  }

  /**
   * Enqueues a commit request.
   * Rejects if capacity is reached, if the queue is shut down, or if divergence occurred.
   * Snapshots the data immediately to preserve state.
   */
  public enqueue(data: any): Promise<void> {
    if (this.isShutdown) {
      return Promise.reject(new Error('DATABASE_SHUTDOWN: Persistence queue is shut down. New requests are rejected.'));
    }

    if (this.isDiverged()) {
      return Promise.reject(
        new Error(
          `PERSISTENCE_DIVERGENCE_HALT: Persistence queue is halted due to primary/backup divergence (${this.divergenceReason || 'unresolved divergence'}).`
        )
      );
    }

    if (this.getOccupiedCount() >= this.maxCapacity) {
      return Promise.reject(new Error(`Persistence queue capacity reached (${this.maxCapacity}). Request rejected.`));
    }

    let snapshot: any;
    try {
      const serialized = JSON.stringify(data);
      if (serialized === undefined) {
        throw new Error('Cannot serialize undefined persistence payload.');
      }
      snapshot = JSON.parse(serialized);
    } catch (err) {
      return Promise.reject(err);
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ data: snapshot, resolve, reject });
      this.process();
    });
  }

  /**
   * Waits until all currently accepted requests (active + pending) settle.
   */
  public async drain(): Promise<void> {
    if (!this.isProcessing && this.queue.length === 0) {
      return Promise.resolve();
    }

    if (this.drainPromise) return this.drainPromise;

    this.drainPromise = new Promise((resolve) => {
      const check = () => {
        if (!this.isProcessing && this.queue.length === 0) {
          this.drainPromise = null;
          resolve();
        } else {
          setTimeout(check, 10);
        }
      };
      check();
    });

    return this.drainPromise;
  }

  /**
   * Stops accepting new requests and waits for existing ones to settle.
   */
  public async shutdown(): Promise<void> {
    this.isShutdown = true;
    return this.drain();
  }

  private async process(): Promise<void> {
    if (this.isProcessing || this.queue.length === 0) {
      return;
    }

    this.isProcessing = true;

    while (this.queue.length > 0) {
      this.activeRequest = this.queue.shift() || null;
      if (!this.activeRequest) continue;

      try {
        await this.engine.commit(this.activeRequest.data);
        this.activeRequest.resolve();
      } catch (err: any) {
        this.activeRequest.reject(err);

        const engineDiverged =
          Boolean(err?.diverged) ||
          Boolean(err?.primaryApplied && !err?.backupApplied && !err?.primaryRestored) ||
          (typeof (this.engine as any)?.isDiverged === 'function' && (this.engine as any).isDiverged());

        if (engineDiverged) {
          this.isDivergedState = true;
          this.divergenceReason = err instanceof Error ? err.message : String(err);
          const haltErr = new Error(
            `PERSISTENCE_DIVERGENCE_HALT: Aborting queued commit due to prior primary/backup divergence (${this.divergenceReason}).`
          );
          while (this.queue.length > 0) {
            const pending = this.queue.shift();
            if (pending) {
              pending.reject(haltErr);
            }
          }
          this.activeRequest = null;
          break;
        }
      } finally {
        this.activeRequest = null;
      }
    }

    this.isProcessing = false;
  }

  public getOccupiedCount(): number {
    return this.queue.length + (this.activeRequest ? 1 : 0);
  }

  public getPendingCount(): number {
    return this.queue.length;
  }
}
