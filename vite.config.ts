import { defineConfig } from 'vite';
import { fetchGitHubContributions } from './api/contributions.mjs';
import { getLeaderboardPayload, submitLeaderboardEntry } from './api/leaderboard.mjs';

function readJsonBody(req: any): Promise<any> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function t1DevApiPlugin() {
  return {
    name: 't1-dev-api',
    configureServer(server: {
      middlewares: { use: (path: string, fn: (req: any, res: any) => Promise<void>) => void };
    }) {
      server.middlewares.use('/api/contributions', async (req, res) => {
        const parsedUrl = new URL(req.url || '/', 'http://localhost');
        const user = parsedUrl.searchParams.get('user') || 'temirlankalm';
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
          const data = await fetchGitHubContributions(user);
          res.statusCode = 200;
          res.end(JSON.stringify(data));
        } catch (err: any) {
          res.statusCode = err?.status || 500;
          res.end(JSON.stringify({ error: err?.message || 'Failed to fetch contributions' }));
        }
      });

      server.middlewares.use('/api/leaderboard', async (req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        try {
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            const result = await submitLeaderboardEntry(body);
            res.statusCode = 200;
            res.end(JSON.stringify(result));
            return;
          }
          const parsedUrl = new URL(req.url || '/', 'http://localhost');
          const circuit = parsedUrl.searchParams.get('circuit') || 'temirlankalm';
          const payload = await getLeaderboardPayload(circuit);
          res.statusCode = 200;
          res.end(JSON.stringify(payload));
        } catch (err: any) {
          res.statusCode = err?.status || 500;
          res.end(JSON.stringify({ error: err?.message || 'Leaderboard error' }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [t1DevApiPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 950,
  },
});
