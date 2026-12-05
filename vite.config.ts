import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, Plugin } from 'vite';

/**
 * Diagnostic helper: Verifies that every local component/module imported
 * in src/App.tsx exactly matches the case-sensitive filename on disk.
 */
function verifyAppImportsCaseSensitivity(projectRoot: string) {
  const appFile = path.resolve(projectRoot, 'src/App.tsx');
  if (!fs.existsSync(appFile)) return [];

  const content = fs.readFileSync(appFile, 'utf-8');
  const importRegex = /(?:import\s+(?:[\w*\s{},]*\s+from\s+)?['"](\.[^'"]+)['"]|import\(['"](\.[^'"]+)['"]\))/g;
  const results: { importPath: string; resolvedFile: string; isExactCase: boolean; actualFile?: string }[] = [];

  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(content)) !== null) {
    const importSpec = match[1] || match[2];
    if (!importSpec.startsWith('.')) continue;

    const sourceDir = path.dirname(appFile);
    const targetDir = path.resolve(sourceDir, path.dirname(importSpec));
    const targetBase = path.basename(importSpec);

    if (fs.existsSync(targetDir)) {
      const dirEntries = fs.readdirSync(targetDir);
      const exactCandidate = dirEntries.find(
        (entry) =>
          entry === targetBase ||
          entry === `${targetBase}.tsx` ||
          entry === `${targetBase}.ts` ||
          entry === `${targetBase}.jsx` ||
          entry === `${targetBase}.js`
      );

      const caseInsensitiveCandidate = dirEntries.find(
        (entry) =>
          entry.toLowerCase() === targetBase.toLowerCase() ||
          entry.toLowerCase() === `${targetBase.toLowerCase()}.tsx` ||
          entry.toLowerCase() === `${targetBase.toLowerCase()}.ts` ||
          entry.toLowerCase() === `${targetBase.toLowerCase()}.jsx` ||
          entry.toLowerCase() === `${targetBase.toLowerCase()}.js`
      );

      if (exactCandidate) {
        results.push({
          importPath: importSpec,
          resolvedFile: path.join(targetDir, exactCandidate),
          isExactCase: true,
          actualFile: exactCandidate,
        });
      } else if (caseInsensitiveCandidate) {
        results.push({
          importPath: importSpec,
          resolvedFile: path.join(targetDir, caseInsensitiveCandidate),
          isExactCase: false,
          actualFile: caseInsensitiveCandidate,
        });
      } else {
        results.push({
          importPath: importSpec,
          resolvedFile: importSpec,
          isExactCase: false,
        });
      }
    }
  }

  return results;
}

/**
 * Diagnostic Vite plugin:
 * 1. Checks case-sensitive imports for src/App.tsx at build start
 * 2. Traverses module graph, logs detailed dependency tree information,
 *    and detects any circular dependencies using DFS cycle detection.
 */
function dependencyDiagnosticsPlugin(): Plugin {
  return {
    name: 'vite-dependency-tree-diagnostics',
    enforce: 'post',
    buildStart() {
      const root = process.cwd();
      const appImports = verifyAppImportsCaseSensitivity(root);
      console.log('\n================================================================');
      console.log('🔍 [DIAGNOSTIC] SRC/APP.TSX CASE-SENSITIVE IMPORT VERIFICATION');
      console.log('================================================================');

      let allMatched = true;
      for (const item of appImports) {
        if (item.isExactCase) {
          console.log(`   ✅ EXACT MATCH: "${item.importPath}" -> ${item.actualFile}`);
        } else {
          allMatched = false;
          console.error(`   ❌ CASE MISMATCH: "${item.importPath}" (found on disk as "${item.actualFile}")`);
        }
      }

      if (allMatched && appImports.length > 0) {
        console.log(`✅ All ${appImports.length} imported components in src/App.tsx strictly match disk casing.`);
      }
      console.log('================================================================\n');
    },

    generateBundle() {
      const cwd = process.cwd();
      const moduleMap = new Map<string, string[]>();
      let totalAppModules = 0;
      let totalVendorModules = 0;

      for (const id of this.getModuleIds()) {
        if (id.includes('node_modules')) {
          totalVendorModules++;
          continue;
        }

        totalAppModules++;
        const relId = path.relative(cwd, id);
        const info = this.getModuleInfo(id);
        if (!info) continue;

        const appDeps = [...info.importedIds, ...info.dynamicallyImportedIds]
          .filter((depId) => !depId.includes('node_modules'))
          .map((depId) => path.relative(cwd, depId));

        moduleMap.set(relId, appDeps);
      }

      // Cycle detection using DFS with recursion stack
      const visited = new Set<string>();
      const recStack = new Set<string>();
      const cycles: string[][] = [];

      function dfs(node: string, currentPath: string[]) {
        visited.add(node);
        recStack.add(node);
        currentPath.push(node);

        const neighbors = moduleMap.get(node) || [];
        for (const neighbor of neighbors) {
          if (!visited.has(neighbor)) {
            dfs(neighbor, [...currentPath]);
          } else if (recStack.has(neighbor)) {
            const startIdx = currentPath.indexOf(neighbor);
            if (startIdx !== -1) {
              const cycle = currentPath.slice(startIdx).concat(neighbor);
              const key = cycle.join(' -> ');
              if (!cycles.some((c) => c.join(' -> ') === key)) {
                cycles.push(cycle);
              }
            }
          }
        }

        recStack.delete(node);
      }

      for (const node of moduleMap.keys()) {
        if (!visited.has(node)) {
          dfs(node, []);
        }
      }

      console.log('\n================================================================');
      console.log('📊 [DIAGNOSTIC] VITE BUILD DEPENDENCY GRAPH & CIRCULAR CHECK');
      console.log('================================================================');
      console.log(`📦 Application Modules in Graph: ${totalAppModules}`);
      console.log(`📚 Vendor/Node Modules in Graph: ${totalVendorModules}`);
      console.log(
        `🔗 Total App Dependency Links: ${Array.from(moduleMap.values()).reduce((sum, deps) => sum + deps.length, 0)}`
      );

      if (cycles.length === 0) {
        console.log('✅ Circular Dependency Check: PASSED (Zero circular dependencies detected in build graph)');
      } else {
        console.warn(`⚠️ Circular Dependency Check: ${cycles.length} Circular Reference(s) Found!`);
        cycles.forEach((cycle, idx) => {
          console.warn(`   [Cycle ${idx + 1}]:\n      ${cycle.join('\n      └──> ')}`);
        });
      }

      console.log('----------------------------------------------------------------');
      console.log('📋 Key Application Modules & Direct Import Counts:');
      const topModules = Array.from(moduleMap.entries())
        .sort((a, b) => b[1].length - a[1].length)
        .slice(0, 10);

      for (const [mod, deps] of topModules) {
        console.log(`   • ${mod} (${deps.length} direct imports)`);
      }
      console.log('================================================================\n');
    },
  };
}

function pruneAistudioDistPlugin(): Plugin {
  return {
    name: 'prune-aistudio-dist',
    buildStart() {
      const aistudioPublic = path.resolve(process.cwd(), 'public/assets/aistudio');
      if (fs.existsSync(aistudioPublic)) {
        try {
          const files = fs.readdirSync(aistudioPublic);
          for (const f of files) {
            if (/\.(mp4|mov|avi|webm|mkv)$/i.test(f) || f.startsWith('Screen_Recording_')) {
              try { fs.unlinkSync(path.join(aistudioPublic, f)); } catch {}
            }
          }
        } catch {}
      }
    },
    closeBundle() {
      const aistudioDist = path.resolve(process.cwd(), 'dist/assets/aistudio');
      if (fs.existsSync(aistudioDist)) {
        try {
          fs.rmSync(aistudioDist, { recursive: true, force: true });
        } catch {
          // ignore
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), dependencyDiagnosticsPlugin(), pruneAistudioDistPlugin()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'lucide-react',
      'motion',
      'canvas-confetti',
      'firebase/app',
      'firebase/auth',
      'firebase/firestore',
    ],
  },
  server: {
    watch: process.env.DISABLE_HMR === 'true' ? null : {},
    fs: {
      strict: true,
      deny: [
        '.env',
        '.env.*',
        '*.pem',
        '*.key',
        'firebase-service-account.json',
        'serviceAccountKey.json',
        '**/firebase-service-account.json',
        '**/serviceAccountKey.json',
        path.resolve(__dirname, 'data'),
        path.resolve(__dirname, 'scripts'),
        path.resolve(__dirname, 'server.ts'),
        path.resolve(__dirname, 'server.js'),
        path.resolve(__dirname, 'server.js.map'),
        '**/.git/**',
      ],
    },
    warmup: {
      clientFiles: [
        './src/main.tsx',
        './src/App.tsx',
        './src/components/UserApp.tsx',
        './src/index.css',
      ],
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        admin: path.resolve(__dirname, 'admin/index.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('lucide-react')) return 'vendor-icons';
            if (id.includes('react')) return 'vendor-react';
            return 'vendor';
          }
        },
      },
    },
  },
});
