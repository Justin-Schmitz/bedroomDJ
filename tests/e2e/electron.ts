/** Electron downloads its program on first use: once, before the test files start side by side. */
export default async function setup() {
  if (!process.env.BDJ_APP) await import('electron');
}
