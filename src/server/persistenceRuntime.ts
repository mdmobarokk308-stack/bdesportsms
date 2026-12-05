import { StagedPersistenceAdapter, AdapterState, AdapterInitializationResult } from './stagedPersistenceAdapter';
import { FileSystem } from './stagedPersistence';
import { AnalyzeRecoveryOptions } from './persistenceRecoveryJournal';
import path from 'path';
import fs from 'fs';

export interface PersistenceConfig {
  primaryPath: string;
  backupPath: string;
  journalDir: string;
  quarantineDir?: string;
  maxCapacity?: number;
  compensateOnBackupFailure?: boolean;
  strictCorruptJournal?: boolean;
  checkFileParityWhenNoJournal?: boolean;
  injectedFs?: FileSystem;
  validateSchema?: (data: any) => { valid: boolean; error?: string };
  onCommitSuccess?: (data: any, content: string, checksum: string) => Promise<void> | void;
  isTest?: boolean;
}

export interface PersistenceRuntime {
  initialize(): Promise<AdapterInitializationResult>;
  initializeSync(): AdapterInitializationResult;
  isInitialized(): boolean;
  closeEnqueue(): void;
  commit(data: any): Promise<{ commitId: string }>;
  getRecoveryStatus(options?: AnalyzeRecoveryOptions): Promise<any>;
  isDiverged(): boolean;
  getState(): AdapterState;
  drain(): Promise<void>;
  shutdown(): Promise<void>;
}

/**
 * createPersistenceRuntime:
 * Isolated factory for constructing the staged persistence system.
 * Rejects incomplete or invalid configurations and ensures no production fallbacks.
 */
export function createPersistenceRuntime(config: PersistenceConfig): PersistenceRuntime {
  if (!config || !config.primaryPath || !config.backupPath || !config.journalDir) {
    throw new Error('PersistenceRuntime: Missing required configuration (primaryPath, backupPath, or journalDir).');
  }

  const primary = path.resolve(config.primaryPath);
  const backup = path.resolve(config.backupPath);
  const journal = path.resolve(config.journalDir);

  if (!primary || !backup || !journal) {
    throw new Error('PersistenceRuntime: Invalid path configuration.');
  }

  if (primary === backup) {
    throw new Error('PersistenceRuntime: Primary and Backup paths must be distinct.');
  }

  // Prevent test environment from targeting production data directory
  if (process.env.NODE_ENV === 'test' || config.isTest) {
    const prodDataDir = path.resolve(process.cwd(), 'data');
    for (const target of [primary, backup, journal]) {
      const rel = path.relative(prodDataDir, target);
      if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        throw new Error(`SECURITY_VIOLATION: PersistenceRuntime cannot target production data directory in test mode: ${target}`);
      }
    }
  }

  if (!fs.existsSync(journal)) {
    fs.mkdirSync(journal, { recursive: true });
  }

  const adapter = new StagedPersistenceAdapter(
    primary,
    backup,
    journal,
    config.validateSchema,
    {
      maxCapacity: config.maxCapacity,
      compensateOnBackupFailure: config.compensateOnBackupFailure,
      strictCorruptJournal: config.strictCorruptJournal,
      checkFileParityWhenNoJournal: config.checkFileParityWhenNoJournal,
      injectedFs: config.injectedFs,
      quarantineDir: config.quarantineDir,
      onCommitSuccess: config.onCommitSuccess,
    }
  );

  return {
    initialize: () => adapter.initialize(),
    initializeSync: () => adapter.initializeSync(),
    isInitialized: () => adapter.isInitialized(),
    closeEnqueue: () => adapter.closeEnqueue(),
    commit: (data: any) => adapter.commit(data),
    getRecoveryStatus: (options?: AnalyzeRecoveryOptions) => adapter.getRecoveryStatus(options),
    isDiverged: () => adapter.isDiverged(),
    getState: () => adapter.getState(),
    drain: () => adapter.drain(),
    shutdown: () => adapter.shutdown(),
  };
}
