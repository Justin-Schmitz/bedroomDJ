// electron-builder afterPack hook: ad hoc signature for the packed macOS app.
// Without a Developer ID nothing else signs it, and Apple Silicon runs no unsigned code.
// With a certificate (CSC_LINK set) electron-builder signs after this hook and replaces it.
const { execFileSync } = require('child_process');
const path = require('path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
