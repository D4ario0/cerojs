import skill from '../../../../skills/cerojs/SKILL.md?raw';
import { docsRoute } from './shared';

/** The table of the skill, with the addresses of this site, so that `llms.txt` and the skill say the same. */
export const routes = skill
  .split(/<!-- \/?routes -->/)[1]!
  .trim()
  .replace(/`([\w/<>-]+)` \|$/gm, `${docsRoute}/$1.md |`);
