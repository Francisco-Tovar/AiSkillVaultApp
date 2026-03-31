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

// Paths
const ANTIGRAVITY_DIR = path.join(process.env.USERPROFILE || process.env.HOME, '.gemini', 'antigravity');
const SKILLS_DIR = path.join(ANTIGRAVITY_DIR, 'skills');
const VAULT_DIR = path.join(ANTIGRAVITY_DIR, 'skills-vault');
const STATE_FILE = path.join(VAULT_DIR, 'state.json');
const BUNDLES_FILE = path.join(__dirname, 'bundles.json');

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
  'libreoffice',
  'linear',
  'security',
]);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Helpers ────────────────────────────────────────────────

function ensureVaultDir() {
  if (!fs.existsSync(VAULT_DIR)) {
    fs.mkdirSync(VAULT_DIR, { recursive: true });
  }
}

function loadState() {
  ensureVaultDir();
  if (!fs.existsSync(STATE_FILE)) {
    return { activeBundles: [], lastUpdated: new Date().toISOString() };
  }
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { activeBundles: [], lastUpdated: new Date().toISOString() };
  }
}

function saveState(state) {
  ensureVaultDir();
  state.lastUpdated = new Date().toISOString();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function loadBundles() {
  if (!fs.existsSync(BUNDLES_FILE)) {
    throw new Error('bundles.json not found. Run "node generate-bundles.js" first.');
  }
  return JSON.parse(fs.readFileSync(BUNDLES_FILE, 'utf8'));
}

function isSkillActive(skillName) {
  const skillPath = path.join(SKILLS_DIR, skillName);
  return fs.existsSync(skillPath) && fs.statSync(skillPath).isDirectory();
}

function isSkillVaulted(skillName) {
  const vaultPath = path.join(VAULT_DIR, skillName);
  return fs.existsSync(vaultPath) && fs.statSync(vaultPath).isDirectory();
}

function moveSkillToVault(skillName) {
  if (PROTECTED_ITEMS.has(skillName)) return { skipped: true, reason: 'protected' };
  
  const src = path.join(SKILLS_DIR, skillName);
  const dest = path.join(VAULT_DIR, skillName);
  
  if (!fs.existsSync(src)) return { skipped: true, reason: 'not-found' };
  if (!fs.statSync(src).isDirectory()) return { skipped: true, reason: 'not-directory' };
  if (fs.existsSync(dest)) return { skipped: true, reason: 'already-vaulted' };
  
  try {
    fs.renameSync(src, dest);
    return { moved: true };
  } catch (e) {
    return { error: e.message };
  }
}

function moveSkillToActive(skillName) {
  const src = path.join(VAULT_DIR, skillName);
  const dest = path.join(SKILLS_DIR, skillName);
  
  if (!fs.existsSync(src)) return { skipped: true, reason: 'not-in-vault' };
  if (fs.existsSync(dest)) return { skipped: true, reason: 'already-active' };
  
  try {
    fs.renameSync(src, dest);
    return { moved: true };
  } catch (e) {
    return { error: e.message };
  }
}

/**
 * Get all skills used by currently active bundles (excluding the target bundle being deactivated).
 */
function getSkillsUsedByActiveBundles(bundlesData, state, excludeBundleId) {
  const usedSkills = new Set();
  for (const bundle of bundlesData.bundles) {
    if (bundle.id === excludeBundleId) continue;
    if (state.activeBundles.includes(bundle.id)) {
      for (const skill of bundle.skills) {
        usedSkills.add(skill);
      }
    }
  }
  return usedSkills;
}

// ─── API Routes ─────────────────────────────────────────────

// Get all bundles with activation status
app.get('/api/bundles', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    
    const result = bundlesData.bundles.map(bundle => ({
      ...bundle,
      active: state.activeBundles.includes(bundle.id),
      activeSkillCount: bundle.skills.filter(s => isSkillActive(s)).length,
      totalSkillCount: bundle.skills.length,
    }));
    
    res.json({
      bundles: result,
      stats: {
        totalBundles: result.length,
        activeBundles: result.filter(b => b.active).length,
        totalSkillFolders: bundlesData.totalSkillFolders,
        activeSkills: countActiveSkills(),
        vaultedSkills: countVaultedSkills(),
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Get stats
app.get('/api/stats', (req, res) => {
  try {
    const state = loadState();
    res.json({
      activeBundles: state.activeBundles.length,
      activeSkills: countActiveSkills(),
      vaultedSkills: countVaultedSkills(),
      lastUpdated: state.lastUpdated,
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

function countActiveSkills() {
  try {
    return fs.readdirSync(SKILLS_DIR).filter(item => {
      if (PROTECTED_ITEMS.has(item)) return false;
      return fs.statSync(path.join(SKILLS_DIR, item)).isDirectory();
    }).length;
  } catch { return 0; }
}

function countVaultedSkills() {
  try {
    if (!fs.existsSync(VAULT_DIR)) return 0;
    return fs.readdirSync(VAULT_DIR).filter(item => {
      const full = path.join(VAULT_DIR, item);
      return item !== 'state.json' && fs.existsSync(full) && fs.statSync(full).isDirectory();
    }).length;
  } catch { return 0; }
}

// Activate a bundle
app.post('/api/bundles/:id/activate', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    const bundleId = req.params.id;
    
    const bundle = bundlesData.bundles.find(b => b.id === bundleId);
    if (!bundle) return res.status(404).json({ error: 'Bundle not found' });
    
    const results = [];
    for (const skill of bundle.skills) {
      results.push({ skill, ...moveSkillToActive(skill) });
    }
    
    if (!state.activeBundles.includes(bundleId)) {
      state.activeBundles.push(bundleId);
    }
    saveState(state);
    
    res.json({
      bundleId,
      action: 'activated',
      results,
      activeSkills: countActiveSkills(),
      vaultedSkills: countVaultedSkills(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Deactivate a bundle
app.post('/api/bundles/:id/deactivate', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    const bundleId = req.params.id;
    
    const bundle = bundlesData.bundles.find(b => b.id === bundleId);
    if (!bundle) return res.status(404).json({ error: 'Bundle not found' });
    
    // Find skills used by other active bundles
    const usedByOthers = getSkillsUsedByActiveBundles(bundlesData, state, bundleId);
    
    const results = [];
    for (const skill of bundle.skills) {
      if (usedByOthers.has(skill)) {
        results.push({ skill, skipped: true, reason: 'used-by-other-active-bundle' });
      } else {
        results.push({ skill, ...moveSkillToVault(skill) });
      }
    }
    
    state.activeBundles = state.activeBundles.filter(id => id !== bundleId);
    saveState(state);
    
    res.json({
      bundleId,
      action: 'deactivated',
      results,
      activeSkills: countActiveSkills(),
      vaultedSkills: countVaultedSkills(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Activate all bundles
app.post('/api/bundles/activate-all', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    
    let moved = 0;
    for (const bundle of bundlesData.bundles) {
      for (const skill of bundle.skills) {
        const result = moveSkillToActive(skill);
        if (result.moved) moved++;
      }
      if (!state.activeBundles.includes(bundle.id)) {
        state.activeBundles.push(bundle.id);
      }
    }
    saveState(state);
    
    res.json({
      action: 'activate-all',
      skillsMoved: moved,
      activeSkills: countActiveSkills(),
      vaultedSkills: countVaultedSkills(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Deactivate all bundles
app.post('/api/bundles/deactivate-all', (req, res) => {
  try {
    const bundlesData = loadBundles();
    const state = loadState();
    
    let moved = 0;
    // Move ALL non-protected skill directories to vault
    const allSkills = fs.readdirSync(SKILLS_DIR).filter(item => {
      if (PROTECTED_ITEMS.has(item)) return false;
      return fs.statSync(path.join(SKILLS_DIR, item)).isDirectory();
    });
    
    for (const skill of allSkills) {
      const result = moveSkillToVault(skill);
      if (result.moved) moved++;
    }
    
    state.activeBundles = [];
    saveState(state);
    
    res.json({
      action: 'deactivate-all',
      skillsMoved: moved,
      activeSkills: countActiveSkills(),
      vaultedSkills: countVaultedSkills(),
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── Start ──────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`\n🏛️  AiSkillVaultApp running at http://localhost:${PORT}`);
  console.log(`📁  Skills dir: ${SKILLS_DIR}`);
  console.log(`🔒  Vault dir:  ${VAULT_DIR}`);
  console.log(`📦  Bundles:    ${BUNDLES_FILE}\n`);
});
