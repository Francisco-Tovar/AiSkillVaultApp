#!/usr/bin/env node
/**
 * generate-bundles.js
 * 
 * Parses the bundles.md documentation to extract all bundle definitions,
 * reads SKILL.md frontmatter for each skill, and outputs bundles.json.
 */

const fs = require('fs');
const path = require('path');

const SKILLS_DIR = path.join(process.env.USERPROFILE || process.env.HOME, '.gemini', 'antigravity', 'skills');
const BUNDLES_MD = path.join(SKILLS_DIR, 'docs', 'users', 'bundles.md');
const OUTPUT_FILE = path.join(__dirname, 'bundles.json');

// Protected items that should never be moved
const PROTECTED_ITEMS = new Set([
  '.antigravity-install-manifest.json',
  '.gitignore',
  'README.md',
  'docs',
  'SPDD',
  'workflow_bundles_readme.md',
  'workflow- bundlesREADME.md',
  'docx',
  'pdf',
  'pptx',
  'xlsx',
  'node_modules',
]);

function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};
  const fm = {};
  match[1].split(/\r?\n/).forEach(line => {
    const idx = line.indexOf(':');
    if (idx === -1) return;
    const key = line.substring(0, idx).trim();
    let val = line.substring(idx + 1).trim();
    // Remove quotes
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    fm[key] = val;
  });
  return fm;
}

function getSkillMetadata(skillName) {
  const skillDir = path.join(SKILLS_DIR, skillName);
  const skillMd = path.join(skillDir, 'SKILL.md');
  
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) {
    return { name: skillName, exists: false, description: 'Skill folder not found', risk: 'unknown', source: 'unknown' };
  }
  
  if (!fs.existsSync(skillMd)) {
    return { name: skillName, exists: true, description: 'No SKILL.md found', risk: 'unknown', source: 'unknown' };
  }
  
  try {
    const content = fs.readFileSync(skillMd, 'utf8');
    const fm = parseFrontmatter(content);
    return {
      name: fm.name || skillName,
      exists: true,
      description: fm.description || '',
      risk: fm.risk || 'unknown',
      source: fm.source || 'unknown',
      dateAdded: fm.date_added || '',
    };
  } catch (e) {
    return { name: skillName, exists: true, description: 'Error reading SKILL.md', risk: 'unknown', source: 'unknown' };
  }
}

function parseBundlesMd() {
  const content = fs.readFileSync(BUNDLES_MD, 'utf8');
  const lines = content.split(/\r?\n/);
  
  const bundles = [];
  let currentSection = '';
  let currentBundle = null;
  let inSkillList = false;
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    
    // Detect section headers (## level)
    const sectionMatch = line.match(/^## (.+)/);
    if (sectionMatch && !line.startsWith('### ') && !line.startsWith('## Quick Start') 
        && !line.startsWith('## 📚 How to Use') && !line.startsWith('## 🧩 Recommended')
        && !line.startsWith('## Learning Paths') && !line.startsWith('## Contributing')
        && !line.startsWith('## Related Documentation')) {
      currentSection = sectionMatch[1].replace(/^[^\w]*/, '').trim();
    }
    
    // Detect bundle headers (### level with emoji)
    const bundleMatch = line.match(/^### (.+)/);
    if (bundleMatch) {
      const rawTitle = bundleMatch[1].trim();
      
      // Skip non-bundle headers
      if (rawTitle.startsWith('1)') || rawTitle.startsWith('2)') || rawTitle.startsWith('3)') 
          || rawTitle.startsWith('4)') || rawTitle === 'Beginner → Intermediate → Advanced') continue;
      
      // Save previous bundle
      if (currentBundle) {
        bundles.push(currentBundle);
      }
      
      // Extract emoji
      const emojiMatch = rawTitle.match(/^(\p{Emoji_Presentation}|\p{Emoji}\uFE0F?)/u);
      const emoji = emojiMatch ? emojiMatch[0] : '📦';
      
      // Create ID from title
      const cleanTitle = rawTitle.replace(/^[\p{Emoji_Presentation}\p{Emoji}\uFE0F\s]*/u, '').trim();
      const nameInQuotes = cleanTitle.match(/["""](.+?)["""]/);
      const displayName = nameInQuotes ? nameInQuotes[1] : cleanTitle;
      const id = displayName.toLowerCase()
        .replace(/the\s+/g, '')
        .replace(/["""''&]/g, '')
        .replace(/\s+pack$/g, '')
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '');
      
      currentBundle = {
        id,
        name: rawTitle,
        emoji,
        section: currentSection,
        description: '',
        pluginStatus: '',
        skills: [],
      };
      inSkillList = false;
      continue;
    }
    
    if (!currentBundle) continue;
    
    // Detect italic description line
    if (line.match(/^_.*_$/) && !currentBundle.description) {
      currentBundle.description = line.replace(/^_|_$/g, '').trim();
      continue;
    }
    
    // Detect plugin status
    if (line.includes('Plugin status:')) {
      currentBundle.pluginStatus = line.replace(/\*\*/g, '').replace('Plugin status:', '').trim();
      continue;
    }
    
    // Detect skill list items: - [`skill-name`](path)
    const skillMatch = line.match(/^- \[`?([^`\]]+)`?\]\(.*?\)(?::?\s*(.*))?/);
    if (skillMatch) {
      // Extract just the skill folder name from the link path or the display name
      let skillName = skillMatch[1];
      // Handle paths like game-development/game-design → just use the full path skill name
      // Also try to extract from the URL
      const urlMatch = line.match(/\]\(.*?skills\/([^/)]+)\/?/);
      if (urlMatch) {
        skillName = urlMatch[1];
      }
      
      // Some skills have sub-paths like game-development/game-design
      // For those, use the folder name as-is
      const subPathMatch = line.match(/\]\(.*?skills\/([^)]+)\/?/);
      if (subPathMatch) {
        const fullPath = subPathMatch[1].replace(/\/$/, '');
        // If it's a simple name, use it; if it has slashes, use the parent
        skillName = fullPath.includes('/') ? fullPath.split('/')[0] : fullPath;
      }
      
      currentBundle.skills.push(skillName);
      continue;
    }
  }
  
  // Don't forget the last bundle
  if (currentBundle) {
    bundles.push(currentBundle);
  }
  
  return bundles;
}

function getAllSkillFolders() {
  return fs.readdirSync(SKILLS_DIR).filter(item => {
    if (PROTECTED_ITEMS.has(item)) return false;
    const fullPath = path.join(SKILLS_DIR, item);
    return fs.statSync(fullPath).isDirectory();
  });
}

function main() {
  console.log('🔍 Parsing bundles.md...');
  const bundles = parseBundlesMd();
  
  console.log(`📦 Found ${bundles.length} bundles`);
  
  // Collect all skills referenced by bundles
  const bundledSkills = new Set();
  
  // Enrich each bundle with skill metadata
  for (const bundle of bundles) {
    console.log(`  📋 ${bundle.name} (${bundle.skills.length} skills)`);
    bundle.skillsMeta = {};
    for (const skillName of bundle.skills) {
      bundledSkills.add(skillName);
      bundle.skillsMeta[skillName] = getSkillMetadata(skillName);
    }
  }
  
  // Find unassigned skills
  const allFolders = getAllSkillFolders();
  const unassigned = allFolders.filter(f => !bundledSkills.has(f));
  
  console.log(`\n📊 Stats:`);
  console.log(`   Total skill folders: ${allFolders.length}`);
  console.log(`   Bundled skills: ${bundledSkills.size}`);
  console.log(`   Unassigned skills: ${unassigned.length}`);
  
  // Create unassigned bundle
  const unassignedBundle = {
    id: '_unassigned',
    name: '📂 Unassigned Skills',
    emoji: '📂',
    section: 'Unassigned',
    description: `${unassigned.length} skills not in any editorial bundle. Toggle to vault/restore them all.`,
    pluginStatus: '',
    skills: unassigned,
    skillsMeta: {},
  };
  
  for (const skillName of unassigned) {
    unassignedBundle.skillsMeta[skillName] = getSkillMetadata(skillName);
  }
  
  // Filter out "combo" recommendation sections that have 0 skills
  const realBundles = bundles.filter(b => b.skills.length > 0);
  
  // Deduplicate skill arrays (e.g., game-development appearing 3 times)
  for (const b of realBundles) {
    b.skills = [...new Set(b.skills)];
  }

  const output = {
    generatedAt: new Date().toISOString(),
    skillsDir: SKILLS_DIR,
    totalSkillFolders: allFolders.length,
    totalBundledSkills: bundledSkills.size,
    totalUnassigned: unassigned.length,
    bundles: [...realBundles, unassignedBundle],
  };
  
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(output, null, 2));
  console.log(`\n✅ Generated ${OUTPUT_FILE}`);
}

main();
