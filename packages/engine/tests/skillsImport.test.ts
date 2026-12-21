import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  analyzeHermesCompatibility,
  exportSkillToZip,
  importSkillFromLocalOrUrl,
  loadSkillsFromRoots,
} from '../src/index';

describe('Skills Step 2: Hermes Compatibility & Importer', () => {
  it('analyzes Hermes tool mappings, ~/.hermes paths, missing runtimes, and platform warnings', () => {
    const report = analyzeHermesCompatibility(
      {
        frontmatter: {
          name: 'hermes-helper',
          description: 'Hermes fixture skill',
          platforms: ['linux'],
          tools: ['terminal', 'file_read', 'todo', 'web_fetch'],
        },
        body: 'Use terminal and file_read. Config is in ~/.hermes/config.yaml. Run python scripts/check.py.',
        supportingFiles: ['scripts/check.py'],
      },
      {
        runtimeChecker: (rt) => rt !== 'python',
        currentPlatform: 'win32',
      }
    );

    expect(report.compatible).toBe(false);
    expect(report.toolMappings.some((m) => m.hermesName === 'terminal' && m.omniTool === 'run_command')).toBe(true);
    expect(report.toolMappings.some((m) => m.hermesName === 'file_read' && m.omniTool === 'read_file')).toBe(true);
    expect(report.toolMappings.some((m) => m.hermesName === 'todo' && m.omniTool === 'update_plan')).toBe(true);
    expect(report.hermesPaths).toContain('~/.hermes/config.yaml');
    expect(report.requiredRuntimes).toEqual([{ runtime: 'python', available: false }]);
    expect(report.platformWarnings.length).toBeGreaterThan(0);
  });

  it('imports from folder and zip as untrusted without running scripts, and exports zip', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'omni-skill-import-'));
    try {
      const srcDir = path.join(tmp, 'src-skill');
      const userSkills = path.join(tmp, 'user-skills');
      fs.mkdirSync(path.join(srcDir, 'scripts'), { recursive: true });
      fs.writeFileSync(
        path.join(srcDir, 'SKILL.md'),
        '---\nname: hermes-imported\ndescription: Imported Hermes skill\nlicense: MIT\n---\nUse terminal to test.',
        'utf8'
      );
      fs.writeFileSync(path.join(srcDir, 'scripts/run.py'), 'print("should never auto run")', 'utf8');

      const imported = await importSkillFromLocalOrUrl(srcDir, userSkills);
      expect(imported.skillName).toBe('hermes-imported');
      expect(imported.compatibility.toolMappings.some((m) => m.omniTool === 'run_command')).toBe(true);

      const loaded = loadSkillsFromRoots({ userDir: userSkills });
      expect(loaded.skills[0].trusted).toBe(false);

      const zipOut = path.join(tmp, 'exported.zip');
      exportSkillToZip(imported.destDir, zipOut);
      expect(fs.existsSync(zipOut)).toBe(true);

      // Re-import from zip
      fs.rmSync(imported.destDir, { recursive: true, force: true });
      const fromZip = await importSkillFromLocalOrUrl(zipOut, userSkills);
      expect(fromZip.skillName).toBe('hermes-imported');
      expect(fs.existsSync(path.join(fromZip.destDir, 'SKILL.md'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
