import { loadConfig } from './config.js';
import { createApp } from './app.js';
import { bootstrapWorkspace } from './db/seed.js';

async function main() {
  const config = loadConfig();
  const instance = await createApp(config);

  const boot = await bootstrapWorkspace(instance.db);
  if (boot.adminCreated) {
    console.log('[seed] Created workspace owner. Generate invites from your authenticated session.');
  }

  const runningScheduler = instance.scheduler.start();

  await instance.app.listen({
    port: config.API_PORT,
    host: config.API_HOST,
  });

  const shutdown = async () => {
    runningScheduler.stop();
    await instance.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal API startup failure:', err);
  process.exit(1);
});
