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

const BUNDLES_FILE = path.join(__dirname, 'bundles.json');
const APP_CONFIG_FILE = path.join(__dirname, 'vault_config.json');

function getPaths() {
  const root = path.join(process.env.USERPROFILE || process.env.HOME, '.gemini', 'antigravity');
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
  if (!fs.existsSync(paths.state)) {
    return { activeBundles: [], lastUpdated: new Date().toISOString() };
  }
  try {
    return JSON.parse(fs.readFileSync(paths.state, 'utf8'));
  } catch {
    return { activeBundles: [], lastUpdated: new Date().toISOString() };
  }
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

function loadBundles() {
  if (!fs.existsSync(BUNDLES_FILE)) {
    throw new Error('bundles.json not found. Run "node generate-bundles.js" first.');
  }
  const base = JSON.parse(fs.readFileSync(BUNDLES_FILE, 'utf8'));
  const user = loadUserBundles();
  const paths = getPaths();
  
  // Custom bundles
  const customBundles = user.bundles.map(b => ({
    ...b,
    isCustom: true,
    section: ' 🌟 Personal Bundles',
    pluginStatus: b.pluginStatus
  }));

  // Identify unassigned skills (those not in base or custom bundles)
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
      name: '???? Unassigned Skills',
      emoji: '????',
      section: '???? Unassigned',
      description: 'Skills not belonging to any specific bundle.',
      skills: unassignedSkills
    });
  }

  return {
    ...base,
    bundles: allBundles
  };
}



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
        
        // Extract basic metadata if it exists
        const folder = isActive ? path.join(paths.skills, s) : path.join(paths.vault, s);
        let desc = '';
        let risk = 'none';
        let source = 'community';

        const manifest = path.join(folder, 'skill.json');
        if (fs.existsSync(manifest)) {
          try {
            const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
            desc = m.description || '';
            risk = m.risk || 'none';
            source = m.source || 'community';
          } catch(e) {}
        }

        skillsMeta[s] = { exists, description: desc, risk, source };
      }

      const active = activeCount > 0 && activeCount === totalCount;
      return { ...b, active, activeSkillCount: activeCount, totalSkillCount: totalCount, skillsMeta };
    });

    res.json({ 
      ...allBundles, 
      bundles,
      stats: {
        totalBundles: bundles.length,
        activeBundles: bundles.filter(b => b.active).length,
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
    const vaultFiles = fs.existsSync(paths.vault) ? fs.readdirSync(paths.vault).filter(f => !PROTECTED_ITEMS.has(f)) : [];
    const activeFiles = fs.existsSync(paths.skills) ? fs.readdirSync(paths.skills).filter(f => !PROTECTED_ITEMS.has(f)) : [];
    
    let allBundles = [];
    try {
      allBundles = loadBundles().bundles;
    } catch(e) {}
    
    function enrich(f, active) {
      const folder = path.join(active ? paths.skills : paths.vault, f);
      let meta = { description: '', risk: 'none', source: 'community' };
      const manifest = path.join(folder, 'skill.json');
      if (fs.existsSync(manifest)) {
        try {
          const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
          meta.description = m.description || '';
          meta.risk = m.risk || 'none';
          meta.source = m.source || 'community';
        } catch(e) {}
      }
      
      const bundlesContaining = allBundles.filter(b => b.skills.includes(f));
      const activatedByBundle = active && bundlesContaining.some(b => {
        return b.skills.every(s => activeFiles.includes(s));
      });

      return {
        name: f,
        active,
        meta,
        bundles: bundlesContaining.map(b => ({
          name: b.name,
          emoji: b.emoji,
          active: b.skills.every(s => activeFiles.includes(s))
        })),
        activatedByBundle
      };
    }

    const skills = [
      ...vaultFiles.map(f => enrich(f, false)),
      ...activeFiles.map(f => enrich(f, true))
    ];
    res.json({ skills });
  } catch (err) {
    res.status(500).json({ error: 'Failed to load skills' });
  }
});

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

// ─── Startup Synchronization ──────────────────────────────────

function syncStateWithFilesystem() {
  console.log('🔄 Sychronizing bundles with filesystem to ensure match...');
  const paths = getPaths();
  const bundlesData = loadBundles();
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

  const inSkills = fs.readdirSync(paths.skills);
  for (const item of inSkills) {
    if (PROTECTED_ITEMS.has(item)) continue;
    if (fs.statSync(path.join(paths.skills, item)).isDirectory() && !shouldBeActive.has(item)) {
      moveSkill(item, false);
      vaultCount++;
    }
  }

  const inVault = fs.readdirSync(paths.vault);
  for (const item of inVault) {
    if (PROTECTED_ITEMS.has(item) || !fs.statSync(path.join(paths.vault, item)).isDirectory()) continue;
    if (shouldBeActive.has(item)) {
      moveSkill(item, true);
      activeCount++;
    }
  }

  if (activeCount > 0 || vaultCount > 0) {
    console.log(`✅ Sync complete: Moved ${vaultCount} to vault, restored ${activeCount} to active.`);
  } else {
    console.log('✅ Folders already perfectly match the active bundles state.');
  }
}

// ─── Start ──────────────────────────────────────────────────

try {
  syncStateWithFilesystem();
} catch(e) {
  console.error('Failed to sync on startup:', e.message);
}

app.listen(PORT, () => {
  const paths = getPaths();
  console.log(`\n🏛️  AI Awesome Skills Vault running at http://localhost:${PORT}`);
  console.log(`📁  Skills dir: ${paths.skills}`);
  console.log(`🔒  Vault dir:  ${paths.vault}`);
  console.log(`📦  Bundles:    ${BUNDLES_FILE}\n`);
});
