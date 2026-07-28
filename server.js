/**
 * server.js — AiSkillVaultApp Backend
 * 
 * Serves the dashboard and provides API for activating/deactivating skill bundles.
 * Moves skill folders between skills/ (active) and skills-vault/ (inactive).
 */

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = 3847;

const APP_CONFIG_FILE = path.join(__dirname, 'vault_config.json');

function getPaths() {
  let root;
  if (fs.existsSync(APP_CONFIG_FILE)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(APP_CONFIG_FILE, 'utf8'));
      if (cfg.antigravityPath) root = cfg.antigravityPath;
    } catch (e) { }
  }
  if (!root) {
    root = process.env.ANTIGRAVITY_PATH || path.join(process.env.USERPROFILE || process.env.HOME, '.gemini', 'antigravity');
  }
  return {
    root,
    skills: path.join(root, 'skills'),
    vault: path.join(root, 'skills-vault'),
    state: path.join(root, 'skills-vault', 'state.json'),
    userBundles: path.join(root, 'skills-vault', 'user_bundles.json')
  };
}

// Protected items that should never be moved (only true system files, NOT skill folders)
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
  'state.json',
  'user_bundles.json'
]);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Helpers ────────────────────────────────────────────────

function ensureVaultDir() {
  const paths = getPaths();
  if (!fs.existsSync(paths.vault)) {
    fs.mkdirSync(paths.vault, { recursive: true });
  }
}

function loadState() {
  const paths = getPaths();
  ensureVaultDir();
  try {
    const s = JSON.parse(fs.readFileSync(paths.state, 'utf8'));
    if (!s.activeBundles) s.activeBundles = [];
    if (!s.favorites) s.favorites = [];
    if (!s.unlockedBundles) s.unlockedBundles = [];
    return s;
  } catch {
    return { activeBundles: [], favorites: [], unlockedBundles: [], lastUpdated: new Date().toISOString() };
  }
}

function parseMetadata(folder) {
  const meta = { description: '', risk: 'none', source: 'community' };

  // 1. Try skill.json
  const manifest = path.join(folder, 'skill.json');
  if (fs.existsSync(manifest)) {
    try {
      const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      meta.description = m.description || '';
      meta.risk = m.risk || 'none';
      meta.source = m.source || 'community';
      return meta;
    } catch (e) { }
  }

  // 2. Try SKILL.md YAML frontmatter
  const skillMd = path.join(folder, 'SKILL.md');
  if (fs.existsSync(skillMd)) {
    try {
      const content = fs.readFileSync(skillMd, 'utf8');
      const lines = content.split('\n');
      if (lines[0].trim() === '---') {
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i].trim();
          if (line === '---') break;
          if (line.includes(':')) {
            const [key, ...valParts] = line.split(':');
            const k = key.trim().toLowerCase();
            let v = valParts.join(':').trim();
            // Remove quotes if present
            if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
              v = v.substring(1, v.length - 1);
            }
            if (k === 'description') meta.description = v;
            if (k === 'risk') meta.risk = v;
            if (k === 'source') meta.source = v;
          }
        }
        return meta;
      }
    } catch (e) { }
  }

  return meta;
}

function saveState(state) {
  const paths = getPaths();
  ensureVaultDir();
  state.lastUpdated = new Date().toISOString();
  fs.writeFileSync(paths.state, JSON.stringify(state, null, 2));
}

function loadUserBundles() {
  const paths = getPaths();
  ensureVaultDir();
  if (!fs.existsSync(paths.userBundles)) return { bundles: [] };
  try { return JSON.parse(fs.readFileSync(paths.userBundles, 'utf8')); }
  catch { return { bundles: [] }; }
}

function saveUserBundles(data) {
  const paths = getPaths();
  ensureVaultDir();
  fs.writeFileSync(paths.userBundles, JSON.stringify(data, null, 2));
}

function parseBundlesMd() {
  const paths = getPaths();
  const bundlesMdPath = path.join(paths.skills, 'docs', 'users', 'bundles.md');
  const bundles = [];

  if (!fs.existsSync(bundlesMdPath)) return { bundles };

  const content = fs.readFileSync(bundlesMdPath, 'utf8');
  const lines = content.split(/\r?\n/);

  let currentSection = '';
  let currentBundle = null;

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
      let skillName = skillMatch[1];
      const urlMatch = line.match(/\]\(.*?skills\/([^/)]+)\/?/);
      if (urlMatch) {
        skillName = urlMatch[1];
      }

      const subPathMatch = line.match(/\]\(.*?skills\/([^)]+)\/?/);
      if (subPathMatch) {
        const fullPath = subPathMatch[1].replace(/\/$/, '');
        skillName = fullPath.includes('/') ? fullPath.split('/')[0] : fullPath;
      }

      currentBundle.skills.push(skillName);
      continue;
    }
  }

  if (currentBundle) {
    bundles.push(currentBundle);
  }

  const realBundles = bundles.filter(b => b.skills.length > 0);
  for (const b of realBundles) {
    b.skills = [...new Set(b.skills)];
  }

  return { bundles: realBundles };
}

function loadBundles() {
  const base = parseBundlesMd();
  const user = loadUserBundles();
  const paths = getPaths();

  // Custom bundles
  const customBundles = user.bundles.map(b => ({
    ...b,
    isCustom: true,
    section: ' 🌟 Personal Bundles',
    pluginStatus: b.pluginStatus
  }));

  // Identify unassigned skills
  const bundledSkills = new Set();
  base.bundles.forEach(b => b.skills.forEach(s => bundledSkills.add(s)));
  customBundles.forEach(b => b.skills.forEach(s => bundledSkills.add(s)));

  const vaultFiles = fs.existsSync(paths.vault) ? fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f) && fs.statSync(path.join(paths.vault, f)).isDirectory()) : [];
  const activeFiles = fs.existsSync(paths.skills) ? fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f) && fs.statSync(path.join(paths.skills, f)).isDirectory()) : [];

  const allSkillsOnDisk = [...activeFiles, ...vaultFiles];
  const unassignedSkills = allSkillsOnDisk.filter(s => !bundledSkills.has(s));

  const allBundles = [...customBundles, ...base.bundles];
  if (unassignedSkills.length > 0) {
    allBundles.push({
      id: '_unassigned',
      name: '📦 Unassigned Skills',
      emoji: '📂',
      section: '📂 Unassigned',
      description: 'Skills not belonging to any specific bundle.',
      skills: unassignedSkills
    });
  }

  return {
    ...base,
    bundles: allBundles
  };
}

// Health check endpoint
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));



function moveSkill(skillName, active) {
  const paths = getPaths();
  const folderPath = path.join(active ? paths.vault : paths.skills, skillName);
  const targetPath = path.join(active ? paths.skills : paths.vault, skillName);

  if (!fs.existsSync(folderPath)) {
    throw new Error(`Skill folder "${skillName}" not found at ${folderPath}`);
  }

  if (!fs.existsSync(active ? paths.skills : paths.vault)) {
    fs.mkdirSync(active ? paths.skills : paths.vault, { recursive: true });
  }

  fs.renameSync(folderPath, targetPath);
}

// ─── Settings API ───────────────────────────────────────────

app.post('/api/update-library', (req, res) => {
  const { exec } = require('child_process');
  const cmd = `npx -y antigravity-awesome-skills@latest`;

  exec(cmd, { cwd: __dirname }, (error, stdout, stderr) => {
    if (error) {
      console.error(`Exec error: ${error}`);
      return res.status(500).json({ success: false, error: error.message, details: stderr });
    }
    res.json({ success: true, output: stdout });
  });
});

// ─── API Routes ─────────────────────────────────────────────

// ─── Custom Bundles CRUD ────────────────────────────────────

app.post('/api/custom-bundles', (req, res) => {
  try {
    const { name, emoji, description, pluginStatus, skills } = req.body;
    if (!name?.trim() || !skills?.length) throw new Error('Name and at least 1 skill required');

    const user = loadUserBundles();
    const newBundle = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      emoji: emoji?.trim() || '🛠️',
      description: description?.trim() || '',
      pluginStatus: pluginStatus || 'Safe',
      skills: skills
    };
    user.bundles.push(newBundle);
    saveUserBundles(user);
    res.json(newBundle);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put('/api/custom-bundles/:id', (req, res) => {
  try {
    const { id } = req.params;
    const { name, emoji, description, pluginStatus, skills } = req.body;
    const user = loadUserBundles();
    const idx = user.bundles.findIndex(b => b.id === id);
    if (idx === -1) throw new Error('Bundle not found');

    user.bundles[idx] = {
      ...user.bundles[idx],
      name: name?.trim() || user.bundles[idx].name,
      emoji: emoji?.trim() || user.bundles[idx].emoji,
      description: description?.trim() ?? user.bundles[idx].description,
      pluginStatus: pluginStatus || user.bundles[idx].pluginStatus,
      skills: skills || user.bundles[idx].skills
    };
    saveUserBundles(user);

    res.json(user.bundles[idx]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete('/api/custom-bundles/:id', (req, res) => {
  try {
    const { id } = req.params;
    const user = loadUserBundles();
    const initialLen = user.bundles.length;
    user.bundles = user.bundles.filter(b => b.id !== id);
    if (user.bundles.length === initialLen) throw new Error('Bundle not found');

    saveUserBundles(user);

    // Auto-remove from state if active
    const state = loadState();
    if (state.activeBundles.includes(id)) {
      state.activeBundles = state.activeBundles.filter(bid => bid !== id);
      saveState(state);
    }

    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Get all bundles with activation status
app.get('/api/bundles', (req, res) => {
  try {
    const paths = getPaths();
    if (!fs.existsSync(paths.vault)) fs.mkdirSync(paths.vault, { recursive: true });
    if (!fs.existsSync(paths.skills)) fs.mkdirSync(paths.skills, { recursive: true });

    // Load state for favorites
    const state = loadState();

    const vaultFiles = fs.existsSync(paths.vault) ? fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f)) : [];
    const activeFiles = fs.existsSync(paths.skills) ? fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f)) : [];

    const vaultSet = new Set(vaultFiles);
    const activeSet = new Set(activeFiles);

    // Merge metadata
    const allBundles = loadBundles();

    // For each bundle, determine activation status based on filesystem
    const bundles = allBundles.bundles.map(b => {
      let activeCount = 0;
      let totalCount = b.skills.length;
      let skillsMeta = {};

      for (const s of b.skills) {
        const isActive = activeSet.has(s);
        const exists = isActive || vaultSet.has(s);
        if (isActive) activeCount++;

        const folder = isActive ? path.join(paths.skills, s) : path.join(paths.vault, s);
        const meta = parseMetadata(folder);
        skillsMeta[s] = { exists, active: isActive, ...meta };
      }

      const fullyActive = activeCount > 0 && activeCount === totalCount;
      const active = state.activeBundles.includes(b.id);
      const unlocked = (state.unlockedBundles || []).includes(b.id);
      const favorite = (state.favorites || []).includes(b.id);

      return { ...b, active, fullyActive, unlocked, favorite, activeSkillCount: activeCount, totalSkillCount: totalCount, skillsMeta };
    });

    res.json({
      ...allBundles,
      bundles,
      stats: {
        totalBundles: bundles.length,
        activeBundles: bundles.filter(b => b.active).length,
        favoriteBundles: bundles.filter(b => b.favorite).length,
        activeSkills: activeFiles.length,
        vaultedSkills: vaultFiles.length
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Failed to load bundles' });
  }
});

app.get('/api/skills', (req, res) => {
  try {
    const paths = getPaths();
    const state = loadState();
    const vaultFiles = fs.existsSync(paths.vault) ? fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f) && fs.statSync(path.join(paths.vault, f)).isDirectory()) : [];
    const activeFiles = fs.existsSync(paths.skills) ? fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f) && fs.statSync(path.join(paths.skills, f)).isDirectory()) : [];

    let allBundles = [];
    try {
      allBundles = loadBundles().bundles;
    } catch (e) { }

    const skills = [
      ...vaultFiles.map(f => enrich(f, false, state, allBundles, activeFiles)),
      ...activeFiles.map(f => enrich(f, true, state, allBundles, activeFiles))
    ];
    res.json({ skills });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load skills' });
  }
});

function enrich(f, active, state, allBundles, activeFiles) {
  const paths = getPaths();
  const folder = path.join(active ? paths.skills : paths.vault, f);
  const meta = parseMetadata(folder);

  const bundlesContaining = allBundles.filter(b => b.skills.includes(f));
  const activatedByBundle = active && bundlesContaining.some(b => {
    const bundleIsActive = state.activeBundles.includes(b.id);
    const bundleIsUnlocked = (state.unlockedBundles || []).includes(b.id);
    return bundleIsActive && !bundleIsUnlocked && b.skills.every(s => activeFiles.includes(s));
  });

  return {
    name: f,
    active,
    meta,
    bundles: bundlesContaining.map(b => ({
      id: b.id,
      name: b.name,
      emoji: b.emoji,
      active: state.activeBundles.includes(b.id),
      unlocked: (state.unlockedBundles || []).includes(b.id)
    })),
    activatedByBundle
  };
}

// Activate a bundle
app.post('/api/bundles/:id/activate', (req, res) => {
  const { id } = req.params;
  const paths = getPaths();
  const state = loadState();
  const bundles = loadBundles().bundles;
  const bundle = bundles.find(b => b.id === id);

  if (!bundle) return res.status(404).json({ error: 'Bundle not found' });

  try {
    const results = bundle.skills.map(skill => {
      const folderPath = path.join(paths.vault, skill);
      if (fs.existsSync(folderPath)) {
        moveSkill(skill, true);
        return { skill, moved: true };
      }
      return { skill, moved: false };
    });

    if (!state.activeBundles.includes(id)) {
      state.activeBundles.push(id);
      saveState(state);
    }

    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Deactivate a bundle
app.post('/api/bundles/:id/deactivate', (req, res) => {
  const { id } = req.params;
  const paths = getPaths();
  const state = loadState();
  const bundles = loadBundles().bundles;
  const bundle = bundles.find(b => b.id === id);

  if (!bundle) return res.status(404).json({ error: 'Bundle not found' });

  try {
    const results = bundle.skills.map(skill => {
      const folderPath = path.join(paths.skills, skill);
      if (fs.existsSync(folderPath)) {
        moveSkill(skill, false);
        return { skill, moved: true };
      }
      return { skill, moved: false };
    });

    state.activeBundles = state.activeBundles.filter(bid => bid !== id);
    saveState(state);

    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle favorite status
app.post('/api/bundles/:id/toggle-favorite', (req, res) => {
  try {
    const { id } = req.params;
    const state = loadState();
    if (!state.favorites) state.favorites = [];

    if (state.favorites.includes(id)) {
      state.favorites = state.favorites.filter(fid => fid !== id);
    } else {
      state.favorites.push(id);
    }

    saveState(state);
    res.json({ success: true, favorite: state.favorites.includes(id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Toggle bundle lock (allow individual skill deactivation)
app.post('/api/bundles/:id/toggle-lock', (req, res) => {
  try {
    const { id } = req.params;
    const state = loadState();
    if (!state.unlockedBundles) state.unlockedBundles = [];

    const isUnlocking = !state.unlockedBundles.includes(id);

    if (state.unlockedBundles.includes(id)) {
      state.unlockedBundles = state.unlockedBundles.filter(bid => bid !== id);

      // If we are locking (removing from unlockedBundles), check if it's active.
      // If active, we should re-sync all its skills to ensuring they are all present.
      if (state.activeBundles.includes(id)) {
        const bundles = loadBundles().bundles;
        const bundle = bundles.find(b => b.id === id);
        if (bundle) {
          const paths = getPaths();
          bundle.skills.forEach(skill => {
            const folderPath = path.join(paths.vault, skill);
            if (fs.existsSync(folderPath)) {
              moveSkill(skill, true);
            }
          });
        }
      }
    } else {
      state.unlockedBundles.push(id);
    }

    saveState(state);
    res.json({ success: true, unlocked: state.unlockedBundles.includes(id) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Activate all bundles
app.post('/api/bundles/activate-all', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    const paths = getPaths();

    let moved = 0;
    for (const bundle of bundlesData.bundles) {
      for (const skill of bundle.skills) {
        const folderPath = path.join(paths.vault, skill);
        if (fs.existsSync(folderPath)) {
          moveSkill(skill, true);
          moved++;
        }
      }
      if (!state.activeBundles.includes(bundle.id)) {
        state.activeBundles.push(bundle.id);
      }
    }
    saveState(state);

    res.json({ action: 'activate-all', skillsMoved: moved });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
// Activate a single skill
app.post('/api/skills/:name/activate', (req, res) => {
  try {
    const { name } = req.params;
    const paths = getPaths();
    const folderPath = path.join(paths.vault, name);
    if (!fs.existsSync(folderPath)) return res.status(404).json({ error: 'Skill not found in vault' });

    moveSkill(name, true);

    const vaultFiles = fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f)).length;
    const activeFiles = fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f)).length;

    res.json({ success: true, activeSkills: activeFiles, vaultedSkills: vaultFiles });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Deactivate a single skill
app.post('/api/skills/:name/deactivate', (req, res) => {
  try {
    const { name } = req.params;
    const paths = getPaths();
    const folderPath = path.join(paths.skills, name);
    if (!fs.existsSync(folderPath)) return res.status(404).json({ error: 'Skill not found in active dir' });

    moveSkill(name, false);

    const vaultFiles = fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f)).length;
    const activeFiles = fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f)).length;

    res.json({ success: true, activeSkills: activeFiles, vaultedSkills: vaultFiles });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Deactivate all bundles
app.post('/api/bundles/deactivate-all', (req, res) => {
  try {
    const state = loadState();
    const paths = getPaths();

    let moved = 0;
    const allSkills = fs.readdirSync(paths.skills).filter(item => {
      if (PROTECTED_ITEMS.has(item)) return false;
      return fs.statSync(path.join(paths.skills, item)).isDirectory();
    });

    for (const skill of allSkills) {
      moveSkill(skill, false);
      moved++;
    }

    state.activeBundles = [];
    saveState(state);

    res.json({
      action: 'deactivate-all',
      skillsMoved: moved
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Truly kill the server — no restart
app.post('/api/stop-server', (req, res) => {
  res.json({ success: true, message: 'Server stopping in 500ms...' });
  setTimeout(() => process.exit(0), 500);
});

// Update skills library via CLI
app.post('/api/update-library', (req, res) => {
  const { exec } = require('child_process');
  const paths = getPaths();
  const targetPath = paths.skills;

  console.log(`🚀 Executing library update: npx agentic-awesome-skills --path "${targetPath}"`);
  exec(`npx agentic-awesome-skills --path "${targetPath}"`, (error, stdout, stderr) => {
    if (error) {
      console.error(`❌ CLI update error: ${error.message}`);
      return res.status(500).json({ success: false, error: error.message });
    }
    console.log(`✅ CLI update finished:\n${stdout}`);
    res.json({ success: true, stdout, stderr });
  });
});

// Restart the server — spawn a detached child THEN exit
app.post('/api/restart-server', (req, res) => {
  res.json({ success: true, message: 'Server restarting...' });
  setTimeout(() => {
    const { spawn } = require('child_process');
    const child = spawn(process.execPath, [__filename], {
      detached: true,
      stdio: 'ignore',
      cwd: __dirname
    });
    child.unref();
    process.exit(0);
  }, 500);
});

// ─── Startup Synchronization ──────────────────────────────────

function syncStateWithFilesystem() {
  console.log('🔄 Synchronizing bundles with filesystem to ensure match...');
  const paths = getPaths();
  let bundlesData;
  try {
    bundlesData = loadBundles();
  } catch (e) {
    console.error('⚠️ Could not load bundles for sync:', e.message);
    return;
  }
  const state = loadState();

  if (!fs.existsSync(paths.skills)) fs.mkdirSync(paths.skills, { recursive: true });
  if (!fs.existsSync(paths.vault)) fs.mkdirSync(paths.vault, { recursive: true });

  const shouldBeActive = new Set();
  for (const bundle of bundlesData.bundles) {
    if (state.activeBundles.includes(bundle.id)) {
      for (const skill of bundle.skills) {
        shouldBeActive.add(skill);
      }
    }
  }

  let vaultCount = 0;
  let activeCount = 0;

  // Process items in active skills dir
  const inSkills = fs.readdirSync(paths.skills);
  for (const item of inSkills) {
    if (PROTECTED_ITEMS.has(item)) continue;
    const itemPath = path.join(paths.skills, item);
    try {
      if (fs.statSync(itemPath).isDirectory() && !shouldBeActive.has(item)) {
        moveSkill(item, false);
        vaultCount++;
      }
    } catch (err) {
      console.warn(`⚠️ Skipped item during sync: ${item} - ${err.message}`);
    }
  }

  // Process items in vault dir
  const inVault = fs.readdirSync(paths.vault);
  for (const item of inVault) {
    if (PROTECTED_ITEMS.has(item)) continue;
    const itemPath = path.join(paths.vault, item);
    try {
      if (fs.statSync(itemPath).isDirectory() && shouldBeActive.has(item)) {
        moveSkill(item, true);
        activeCount++;
      }
    } catch (err) {
      console.warn(`⚠️ Skipped item during sync: ${item} - ${err.message}`);
    }
  }

  if (activeCount > 0 || vaultCount > 0) {
    console.log(`✅ Sync complete: Moved ${vaultCount} to vault, restored ${activeCount} to active.`);
  } else {
    console.log('✅ Folders already perfectly match the active bundles state.');
  }
}

// ─── Start ──────────────────────────────────────────────────

syncStateWithFilesystem();

app.listen(PORT, () => {
  const paths = getPaths();
  console.log(`\n🏛️  AI Awesome Skills Vault running at http://localhost:${PORT}`);
  console.log(`📁  Skills dir: ${paths.skills}`);
  console.log(`🔒  Vault dir:  ${paths.vault}\n`);
});
