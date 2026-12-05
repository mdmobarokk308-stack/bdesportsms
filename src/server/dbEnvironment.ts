import fs from 'fs';
import os from 'os';
import path from 'path';

export type AppRuntimeEnvironment = 'test' | 'development' | 'preview' | 'production';

export interface EnvironmentPersistencePaths {
  environment: AppRuntimeEnvironment;
  dataDir: string;
  primaryPath: string;
  backupPath: string;
  journalDir: string;
  quarantineDir: string;
  evidenceDir: string;
  snapshotMirrorDir: string | null;
  allowAutoInitMissingDb: boolean;
  isProduction: boolean;
  isCustomPersistentDir: boolean;
}

export interface StorageDurabilityReport {
  environment: AppRuntimeEnvironment;
  dataDir: string;
  platform: 'cloud_run' | 'render' | 'local';
  isCloudHosted: boolean;
  hasConfiguredPersistentDir: boolean;
  hasRemoteMirror: boolean;
  onSeparateMount: boolean;
  isEphemeralRisk: boolean;
  warningMessage?: string;
}

/**
 * Classifies the runtime environment strictly into:
 * - 'test'        (automated test runners)
 * - 'preview'     (AI Studio preview host / APP_ENV=preview)
 * - 'development' (local dev / AI Studio dev workspace / NODE_ENV=development)
 * - 'production'  (explicit production deployment)
 *
 * Development and preview environments are strictly isolated from production storage.
 */
export function resolveAppEnvironment(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv
): AppRuntimeEnvironment {
  if (
    env.NODE_ENV === 'test' ||
    argv.some((arg) => arg.includes('.test.') || arg.endsWith('test') || arg.includes('/tests/'))
  ) {
    return 'test';
  }

  const explicitAppEnv = String(env.BD_ESPORTS_ENV || env.APP_ENV || '').trim().toLowerCase();
  if (explicitAppEnv === 'preview') return 'preview';
  if (explicitAppEnv === 'development' || explicitAppEnv === 'dev') return 'development';

  const appUrlHint = String(env.APP_URL || env.RENDER_EXTERNAL_URL || env.K_SERVICE || '').toLowerCase();
  if (appUrlHint.includes('ais-pre-')) {
    return 'preview';
  }

  if (explicitAppEnv === 'production') {
    return 'production';
  }

  if (env.NODE_ENV === 'production') {
    return 'production';
  }

  if (appUrlHint.includes('ais-dev-')) {
    return 'development';
  }

  return 'development';
}

/**
 * Resolves completely separated storage paths per runtime environment.
 * - production:  <PERSISTENT_DATA_DIR || DATA_DIR || <cwd>/data>/db.json
 * - preview:     <PERSISTENT_DATA_DIR/preview || <cwd>/data/preview>/db.preview.json
 * - development: <PERSISTENT_DATA_DIR/dev || <cwd>/data/dev>/db.dev.json
 * - test:        <tmpdir>/bdesports-test-isolated-<pid> (never touches cwd/data)
 */
export function resolveAppEnvironmentPaths(options?: {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  argv?: string[];
}): EnvironmentPersistencePaths {
  const cwd = options?.cwd || process.cwd();
  const env = options?.env || process.env;
  const argv = options?.argv || process.argv;
  const environment = resolveAppEnvironment(env, argv);

  const configuredRootRaw = String(env.PERSISTENT_DATA_DIR || env.DATA_DIR || '').trim();
  const isCustomPersistentDir = configuredRootRaw.length > 0;
  const baseRoot = isCustomPersistentDir
    ? path.resolve(configuredRootRaw)
    : path.resolve(cwd, 'data');

  const snapshotDirRaw = String(env.DB_SNAPSHOT_DIR || '').trim();
  const snapshotMirrorDir = snapshotDirRaw ? path.resolve(snapshotDirRaw) : null;

  if (environment === 'test') {
    const testDir = path.resolve(os.tmpdir(), 'bdesports-test-isolated');
    return {
      environment,
      dataDir: testDir,
      primaryPath: path.join(testDir, 'db.test.json'),
      backupPath: path.join(testDir, 'db.test.backup.json'),
      journalDir: testDir,
      quarantineDir: testDir,
      evidenceDir: path.join(testDir, 'evidence'),
      snapshotMirrorDir: null,
      allowAutoInitMissingDb: false,
      isProduction: false,
      isCustomPersistentDir: false,
    };
  }

  if (environment === 'production') {
    return {
      environment,
      dataDir: baseRoot,
      primaryPath: path.join(baseRoot, 'db.json'),
      backupPath: path.join(baseRoot, 'db.backup.json'),
      journalDir: baseRoot,
      quarantineDir: baseRoot,
      evidenceDir: path.join(baseRoot, 'evidence'),
      snapshotMirrorDir,
      allowAutoInitMissingDb: false, // STRICT FAIL-CLOSED IN PRODUCTION
      isProduction: true,
      isCustomPersistentDir,
    };
  }

  if (environment === 'preview') {
    const previewDir = path.join(baseRoot, 'preview');
    return {
      environment,
      dataDir: previewDir,
      primaryPath: path.join(previewDir, 'db.preview.json'),
      backupPath: path.join(previewDir, 'db.preview.backup.json'),
      journalDir: previewDir,
      quarantineDir: previewDir,
      evidenceDir: path.join(previewDir, 'evidence'),
      snapshotMirrorDir: snapshotMirrorDir ? path.join(snapshotMirrorDir, 'preview') : null,
      allowAutoInitMissingDb: true,
      isProduction: false,
      isCustomPersistentDir,
    };
  }

  // 'development'
  const devDir = path.join(baseRoot, 'dev');
  return {
    environment: 'development',
    dataDir: devDir,
    primaryPath: path.join(devDir, 'db.dev.json'),
    backupPath: path.join(devDir, 'db.dev.backup.json'),
    journalDir: devDir,
    quarantineDir: devDir,
    evidenceDir: path.join(devDir, 'evidence'),
    snapshotMirrorDir: snapshotMirrorDir ? path.join(snapshotMirrorDir, 'dev') : null,
    allowAutoInitMissingDb: true,
    isProduction: false,
    isCustomPersistentDir,
  };
}

/**
 * Checks whether targetDir sits on a separate filesystem mount from '/'
 * so ephemeral container root overlays on Cloud Run or Render can be detected reliably.
 */
function isDirectoryOnSeparateMount(targetDir: string): boolean {
  try {
    let checkPath = path.resolve(targetDir);
    while (!fs.existsSync(checkPath)) {
      const parent = path.dirname(checkPath);
      if (parent === checkPath) break;
      checkPath = parent;
    }
    if (!fs.existsSync(checkPath) || !fs.existsSync('/')) {
      return false;
    }
    const targetStat = fs.statSync(checkPath);
    const rootStat = fs.statSync('/');
    return targetStat.dev !== rootStat.dev;
  } catch {
    return false;
  }
}

export function inspectStorageDurability(
  paths: EnvironmentPersistencePaths,
  env: NodeJS.ProcessEnv = process.env
): StorageDurabilityReport {
  const isCloudRun = Boolean(env.K_SERVICE || env.K_REVISION);
  const isRender = Boolean(env.RENDER || env.RENDER_SERVICE_ID || env.RENDER_INSTANCE_ID);
  const platform: StorageDurabilityReport['platform'] = isCloudRun
    ? 'cloud_run'
    : isRender
    ? 'render'
    : 'local';
  const isCloudHosted = isCloudRun || isRender;

  const resolvedDataDir = path.resolve(paths.dataDir);
  const tmpRoot = path.resolve(os.tmpdir());
  const isEphemeralTmpDir =
    resolvedDataDir === tmpRoot ||
    resolvedDataDir.startsWith(tmpRoot + path.sep) ||
    resolvedDataDir === '/tmp' ||
    resolvedDataDir.startsWith('/tmp/') ||
    resolvedDataDir === '/dev/shm' ||
    resolvedDataDir.startsWith('/dev/shm/');

  // Phase 1 has NO verified automatic remote replication + startup recovery.
  // DB_REMOTE_MIRROR_URL, GCS_PERSISTENCE_BUCKET, and commit-only DB_SNAPSHOT_DIR must NEVER bypass durability checks.
  const unverifiedMirrorVars = [
    String(env.DB_REMOTE_MIRROR_URL || '').trim() ? 'DB_REMOTE_MIRROR_URL' : '',
    String(env.GCS_PERSISTENCE_BUCKET || '').trim() ? 'GCS_PERSISTENCE_BUCKET' : '',
    String(env.DB_SNAPSHOT_DIR || '').trim() ? 'DB_SNAPSHOT_DIR (commit-mirror only, no auto-recovery)' : '',
  ].filter(Boolean);

  const hasRemoteMirror = false;
  const onSeparateMount = !isEphemeralTmpDir && isDirectoryOnSeparateMount(paths.dataDir);
  const hasDurableLocalMount = paths.isCustomPersistentDir && onSeparateMount;
  const requireSeparateMountAlways = env.REQUIRE_DURABLE_STORAGE === 'true';

  const isEphemeralRisk = paths.isProduction
    ? isCloudHosted
      ? !hasDurableLocalMount
      : isEphemeralTmpDir || !paths.isCustomPersistentDir || (requireSeparateMountAlways && !onSeparateMount)
    : false;

  let warningMessage: string | undefined;
  if (paths.isProduction && isEphemeralRisk) {
    const mirrorNote =
      unverifiedMirrorVars.length > 0
        ? ` Unverified/non-recoverable mirror settings ignored for durability: ${unverifiedMirrorVars.join(', ')}.`
        : '';
    warningMessage =
      `EPHEMERAL_STORAGE_RISK (${platform}): Production dataDir "${paths.dataDir}" lacks verified durable persistent storage (PERSISTENT_DATA_DIR/DATA_DIR on a persistent non-ephemeral disk/volume mount).${mirrorNote} Data will NOT survive container rebuild/redeploy unless persistent storage is mounted.`;
  }

  return {
    environment: paths.environment,
    dataDir: paths.dataDir,
    platform,
    isCloudHosted,
    hasConfiguredPersistentDir: paths.isCustomPersistentDir,
    hasRemoteMirror,
    onSeparateMount,
    isEphemeralRisk,
    warningMessage,
  };
}
