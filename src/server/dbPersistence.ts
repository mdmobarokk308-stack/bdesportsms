import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

/**
 * ============================================================================
 * BD ESPORTS MS — PRODUCTION PERSISTENCE & STRUCTURAL SAFETY HELPER
 * ============================================================================
 * Provides:
 * 1. validateDBStructure: Validates JSON syntax and general collection integrity.
 * 2. validateFinancialIntegrity: Verifies absence of duplicate prizeAwards or
 *    duplicate awarded ledger TrxIDs without mutating valid business data.
 * 3. atomicWriteFileSync: Writes to a unique temp file on the same filesystem,
 *    flushes via fsync(fd), verifies readback checksum, atomically renames,
 *    and fsyncs parent directory. Never swallows errors.
 * 4. atomicPersistSync: Two-stage atomic commit (Primary first, then Backup)
 *    with compensating rollback if backup write fails.
 * 5. SafePersistenceQueue: Serializes saves cleanly without dropped writes.
 * 6. cleanDanglingTempFiles: Purges orphaned temp files from crashed writes.
 * ============================================================================
 */

export interface ValidationResult {
  valid: boolean;
  error?: string;
  data?: any;
}

export function sha256Hex(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Generic structural integrity validator.
 * Validates root object and collection types without hardcoding specific records.
 */
export function validateDBStructure(raw: string | object): ValidationResult {
  let parsed: any;
  if (typeof raw === 'string') {
    if (!raw.trim()) {
      return { valid: false, error: 'Payload is empty' };
    }
    try {
      parsed = JSON.parse(raw);
    } catch (err: any) {
      return { valid: false, error: `JSON parse error: ${err.message}` };
    }
  } else {
    parsed = raw;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'Root data must be a non-null object' };
  }

  // Ensure essential collections are arrays if present
  const arrayCollections = [
    'users',
    'sessions',
    'adminSessions',
    'matches',
    'transactions',
    'notifications',
    'scheduledNotifications',
    'banners',
    'vouchers',
    'mfsSmsRecords',
    'topupCategories',
    'topupProducts',
    'topupPackages',
    'deletedMatchIds',
    'tournamentSubmissions',
    'tournamentAuditLogs',
    'prizeAwards',
    'fcmTokens',
    'pushSubscriptions',
  ];
  for (const col of arrayCollections) {
    if (parsed[col] !== undefined && !Array.isArray(parsed[col])) {
      return { valid: false, error: `Collection '${col}' must be an array` };
    }
  }

  // Ensure object collections have valid non-array object shape when present
  const objectCollections = ['settings', 'notice', 'securityState', 'cms'];
  for (const col of objectCollections) {
    if (
      parsed[col] !== undefined &&
      (typeof parsed[col] !== 'object' || parsed[col] === null || Array.isArray(parsed[col]))
    ) {
      return { valid: false, error: `Collection '${col}' must be an object` };
    }
  }

  return { valid: true, data: parsed };
}

/**
 * Verifies critical financial & tournament integrity invariants:
 * - No duplicate transaction IDs
 * - No duplicate approved match_prize AWARD-* trxIds
 * - No duplicate prizeAwards[].awardId records
 */
export function validateFinancialIntegrity(data: any): ValidationResult {
  const base = validateDBStructure(data);
  if (!base.valid) return base;
  const parsed = base.data;

  if (Array.isArray(parsed.transactions)) {
    const seenIds = new Set<string>();
    const seenAwardTrx = new Set<string>();
    const seenApprovedDepositCanonicalTrx = new Set<string>();

    for (const tx of parsed.transactions) {
      if (!tx || typeof tx !== 'object') continue;
      if (typeof tx.id === 'string' && tx.id.trim()) {
        if (seenIds.has(tx.id)) {
          return { valid: false, error: `Duplicate transaction id detected: ${tx.id}` };
        }
        seenIds.add(tx.id);
      }
      if (tx.type === 'match_prize' && tx.status === 'approved' && typeof tx.trxId === 'string' && tx.trxId.startsWith('AWARD-')) {
        if (seenAwardTrx.has(tx.trxId)) {
          return { valid: false, error: `Duplicate prize award ledger trxId detected: ${tx.trxId}` };
        }
        seenAwardTrx.add(tx.trxId);
      }
      if (tx.type === 'deposit' && tx.status === 'approved' && typeof tx.canonicalTrxId === 'string' && tx.canonicalTrxId.trim()) {
        const key = `${String(tx.method || '').toLowerCase()}:${tx.canonicalTrxId.trim().toUpperCase()}`;
        if (seenApprovedDepositCanonicalTrx.has(key)) {
          return { valid: false, error: `Duplicate approved deposit TrxID detected: ${key}` };
        }
        seenApprovedDepositCanonicalTrx.add(key);
      }
    }
  }

  if (Array.isArray(parsed.prizeAwards)) {
    const seenAwardIds = new Set<string>();
    for (const award of parsed.prizeAwards) {
      if (!award || typeof award !== 'object') continue;
      if (typeof award.awardId === 'string' && award.awardId.trim()) {
        if (seenAwardIds.has(award.awardId)) {
          return { valid: false, error: `Duplicate prizeAwards.awardId detected: ${award.awardId}` };
        }
        seenAwardIds.add(award.awardId);
      }
    }
  }

  return { valid: true, data: parsed };
}

function fsyncDirSafeSync(dir: string): void {
  let dirFd: number | null = null;
  try {
    dirFd = fs.openSync(dir, 'r');
    fs.fsyncSync(dirFd);
  } catch (err: any) {
    // Some container/virtual filesystems do not support fsync on directory descriptors (EINVAL/EBADF/EISDIR/EPERM)
    const code = err?.code;
    if (code !== 'EINVAL' && code !== 'EBADF' && code !== 'EISDIR' && code !== 'EPERM' && code !== 'EACCES') {
      throw err;
    }
  } finally {
    if (dirFd !== null) {
      try {
        fs.closeSync(dirFd);
      } catch {}
    }
  }
}

/**
 * Writes data atomically to target file using:
 * unique temp file -> fsync(fd) -> readback checksum verification -> renameSync -> fsync(dir).
 * If any error occurs, cleans up the temp file and re-throws the error.
 * Errors are NEVER swallowed.
 */
export function atomicWriteFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  const baseName = path.basename(targetPath);
  const rand = crypto.randomBytes(4).toString('hex');
  const tmpPath = path.join(dir, `.${baseName}.tmp.${process.pid}.${Date.now()}.${rand}`);
  const expectedChecksum = sha256Hex(content);

  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', 0o600);
    const buf = Buffer.from(content, 'utf-8');
    let offset = 0;
    while (offset < buf.length) {
      const written = fs.writeSync(fd, buf, offset, buf.length - offset);
      if (written <= 0) {
        throw new Error(`Short write writing temp file ${tmpPath}`);
      }
      offset += written;
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;

    // Verify disk write integrity before committing rename
    const verifyRaw = fs.readFileSync(tmpPath, 'utf-8');
    if (sha256Hex(verifyRaw) !== expectedChecksum) {
      throw new Error(`READBACK_CHECKSUM_MISMATCH: Written temp file checksum mismatch for ${targetPath}`);
    }

    fs.renameSync(tmpPath, targetPath);
    fsyncDirSafeSync(dir);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    if (fs.existsSync(tmpPath)) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {}
    }
    throw err;
  }
}

export interface PersistenceResult {
  success: boolean;
  primaryWritten: boolean;
  backupWritten: boolean;
}

export type WriteFileSyncFn = (targetPath: string, content: string) => void;

export interface AtomicPersistHooks {
  writePrimary?: WriteFileSyncFn;
  writeBackup?: WriteFileSyncFn;
  writeRestore?: WriteFileSyncFn;
  writer?: WriteFileSyncFn;
}

/**
 * Two-stage atomic persistence with compensating rollback:
 * 1. Atomically commits data to primaryPath. If this fails, backup is untouched.
 * 2. Atomically commits data to backupPath.
 * 3. If primary succeeds but backup fails, attempts compensating restoration of
 *    primaryPath from previous known-good backupPath to maintain disk parity.
 * Never swallows errors. If either fails, throws an error with context.
 */
export function atomicPersistSync(
  primaryPath: string,
  backupPath: string,
  data: any,
  hooks?: AtomicPersistHooks
): PersistenceResult {
  const validation = validateDBStructure(data);
  if (!validation.valid) {
    throw new Error(`PERSISTENCE_VALIDATION_FAILED: ${validation.error}`);
  }

  const content = JSON.stringify(data, null, 2);
  const writePrimary = hooks?.writePrimary || hooks?.writer || atomicWriteFileSync;
  const writeBackup = hooks?.writeBackup || hooks?.writer || atomicWriteFileSync;
  const writeRestore = hooks?.writeRestore || hooks?.writer || atomicWriteFileSync;

  // Stage 1: Commit to Primary
  try {
    writePrimary(primaryPath, content);
  } catch (err: any) {
    throw new Error(`PRIMARY_PERSISTENCE_FAILED: ${err.message}`);
  }

  // Stage 2: Commit to Backup (only reached if Stage 1 succeeded)
  try {
    writeBackup(backupPath, content);
  } catch (backupErr: any) {
    // Stage 1 succeeded, but Stage 2 failed!
    // Compensating restoration: restore primaryPath from the previous known-good backupPath.
    let restorationError: any = null;
    let backupWasValid = false;

    try {
      if (!fs.existsSync(backupPath)) {
        throw new Error(`Previous backup file does not exist at ${backupPath}`);
      }
      const previousBackupRaw = fs.readFileSync(backupPath, 'utf-8');
      const backupValidation = validateDBStructure(previousBackupRaw);
      if (!backupValidation.valid) {
        throw new Error(`Previous backup file is invalid or corrupt: ${backupValidation.error}`);
      }
      backupWasValid = true;
      writeRestore(primaryPath, previousBackupRaw);
    } catch (restoreErr: any) {
      restorationError = restoreErr;
    }

    if (backupWasValid && !restorationError) {
      throw new Error(
        `BACKUP_PERSISTENCE_FAILED_PRIMARY_RESTORED: Primary write succeeded, but backup write failed (${backupErr.message}). ` +
        `Primary was safely restored from previous backup to maintain parity. Overall save failed.`
      );
    } else {
      const restoreMsg = restorationError ? restorationError.message : 'Backup file was missing or invalid';
      throw new Error(
        `CRITICAL_PERSISTENCE_DESYNC [BACKUP_PERSISTENCE_FAILED]: Backup write failed (${backupErr.message}) AND primary restoration failed (${restoreMsg}). ` +
        `Primary and backup may diverge!`
      );
    }
  }

  return {
    success: true,
    primaryWritten: true,
    backupWritten: true,
  };
}

/**
 * SafePersistenceQueue:
 * Ensures sequential disk writes without dropped mutations or swallowed errors.
 * If multiple save calls occur concurrently, pending calls coalesce into the next
 * cycle with the latest data, and all waiting callers are resolved or rejected accurately.
 */
export class SafePersistenceQueue {
  private isWriting = false;
  private primaryPath: string;
  private backupPath: string;
  private getCurrentData: () => any;
  private hooks?: AtomicPersistHooks;
  private waiters: Array<{ resolve: (res: PersistenceResult) => void; reject: (err: any) => void }> = [];
  private hasPendingSave = false;
  private isClosed = false;
  private diverged = false;
  private divergenceError: Error | null = null;
  private idleWaiters: Array<() => void> = [];

  constructor(primaryPath: string, backupPath: string, getCurrentData: () => any, hooks?: AtomicPersistHooks) {
    this.primaryPath = primaryPath;
    this.backupPath = backupPath;
    this.getCurrentData = getCurrentData;
    this.hooks = hooks;
  }

  public isIdle(): boolean {
    return !this.isWriting && !this.hasPendingSave && this.waiters.length === 0;
  }

  public isShuttingDown(): boolean {
    return this.isClosed;
  }

  public closeEnqueue(): void {
    this.isClosed = true;
  }

  public isDiverged(): boolean {
    return this.diverged;
  }

  public getDivergenceError(): Error | null {
    return this.divergenceError;
  }

  public waitForIdle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.idleWaiters.push(resolve);
    });
  }

  public async drainAndClose(): Promise<void> {
    this.isClosed = true;
    await this.waitForIdle();
  }

  public save(): Promise<PersistenceResult> {
    if (this.isClosed) {
      return Promise.reject(new Error('DATABASE_SHUTDOWN: Persistence queue is closed. No new writes accepted.'));
    }
    if (this.diverged) {
      return Promise.reject(
        new Error(
          `PERSISTENCE_DIVERGENCE_HALT: SafePersistenceQueue is locked in fail-closed state due to prior primary/backup divergence (${this.divergenceError?.message || 'unresolved divergence'}).`
        )
      );
    }
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.hasPendingSave = true;
      this.processQueue();
    });
  }

  private notifyIdleWaiters(): void {
    if (this.isIdle() && this.idleWaiters.length > 0) {
      const waiters = [...this.idleWaiters];
      this.idleWaiters = [];
      for (const waiter of waiters) {
        waiter();
      }
    }
  }

  private async processQueue(): Promise<void> {
    if (this.isWriting) {
      return;
    }

    if (!this.hasPendingSave || this.waiters.length === 0) {
      this.notifyIdleWaiters();
      return;
    }

    this.isWriting = true;
    this.hasPendingSave = false;

    const currentWaiters = [...this.waiters];
    this.waiters = [];

    try {
      const dataToSave = this.getCurrentData();
      const result = atomicPersistSync(this.primaryPath, this.backupPath, dataToSave, this.hooks);
      this.isWriting = false;

      for (const waiter of currentWaiters) {
        waiter.resolve(result);
      }
    } catch (err: any) {
      this.isWriting = false;

      if (err && typeof err.message === 'string' && err.message.includes('CRITICAL_PERSISTENCE_DESYNC')) {
        this.diverged = true;
        this.divergenceError = err instanceof Error ? err : new Error(String(err));
      }

      for (const waiter of currentWaiters) {
        waiter.reject(err);
      }

      if (this.diverged) {
        const pendingWaiters = [...this.waiters];
        this.waiters = [];
        this.hasPendingSave = false;
        const haltErr = new Error(
          `PERSISTENCE_DIVERGENCE_HALT: Aborting queued save due to prior primary/backup divergence (${this.divergenceError?.message || 'diverged'}).`
        );
        for (const waiter of pendingWaiters) {
          waiter.reject(haltErr);
        }
        this.notifyIdleWaiters();
        return;
      }
    }

    if (this.hasPendingSave && this.waiters.length > 0) {
      this.processQueue();
    } else {
      this.notifyIdleWaiters();
    }
  }
}

/**
 * Cleans up any dangling temporary files matching .*.tmp.*, .*.staged.*, or .*.restore.* in the given directory.
 */
export function cleanDanglingTempFiles(directory: string): number {
  if (!fs.existsSync(directory)) return 0;
  let count = 0;
  try {
    const files = fs.readdirSync(directory);
    for (const f of files) {
      if (f.includes('.tmp.') || f.includes('.staged.') || f.includes('.restore.')) {
        const fullPath = path.join(directory, f);
        try {
          fs.unlinkSync(fullPath);
          count++;
        } catch {}
      }
    }
  } catch {}
  return count;
}
