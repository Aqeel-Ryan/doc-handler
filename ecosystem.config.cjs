// Dev process list for `pnpm stack:up` (pm2). Infra and OCR run in docker compose; see package.json.
const app = (name, filter) => ({
  name: `marsa-${name}`,
  script: 'pnpm',
  args: `--filter ${filter} dev`,
  cwd: __dirname,
  autorestart: false,
  time: true,
});

module.exports = {
  apps: [app('api', '@marsa/api'), app('worker', '@marsa/worker'), app('web', '@marsa/web')],
};
