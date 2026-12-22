import { defineConfig } from 'vite';
import { fetchGitHubContributions } from './api/contributions.mjs';

function contributionsDevPlugin() {
  return {
    name: 't1-contributions-api',
    configureServer(server: { middlewares: { use: (path: string, fn: (req: any, res: any) => Promise<void>) => void } }) {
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
    },
  };
}

export default defineConfig({
  plugins: [contributionsDevPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
});
