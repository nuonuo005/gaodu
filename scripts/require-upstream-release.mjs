import { spawnSync } from 'node:child_process';

const result = spawnSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' });
if (result.status !== 0 ||
    !/^(?:https:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)kuangjiajia\/kaitox-toolkit(?:\.git)?\/?$/i
      .test(result.stdout?.trim() ?? '')) {
  console.error('Upstream release commands require the Kaitox upstream checkout. Build this project with npm run package:preview.');
  process.exitCode = 1;
}
