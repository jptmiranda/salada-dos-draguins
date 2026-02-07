import { readFileSync, writeFileSync } from 'node:fs';

const TOKEN = readFileSync('.env', 'utf-8').match(/DISCORD_BOT_TOKEN=(.+)/)?.[1]?.trim();
if (!TOKEN) { console.error('Missing DISCORD_BOT_TOKEN in .env'); process.exit(1); }

const USERS_PATH = 'public/data/users.json';
const users = JSON.parse(readFileSync(USERS_PATH, 'utf-8'));

const API = 'https://discord.com/api/v10';
const HEADERS = { Authorization: `Bot ${TOKEN}`, 'Content-Type': 'application/json' };

function avatarUrl(userId, hash, discriminator) {
  if (!hash) {
    // Default avatar
    const idx = discriminator !== '0' ? parseInt(discriminator, 10) % 5 : (BigInt(userId) >> 22n) % 6n;
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  }
  const ext = hash.startsWith('a_') ? 'gif' : 'png';
  return `https://cdn.discordapp.com/avatars/${userId}/${hash}.${ext}?size=512`;
}

async function fetchUser(userId) {
  const res = await fetch(`${API}/users/${userId}`, { headers: HEADERS });

  if (res.status === 429) {
    const retry = parseFloat(res.headers.get('retry-after') || '2');
    console.log(`  Rate limited, waiting ${retry}s...`);
    await new Promise(r => setTimeout(r, retry * 1000 + 500));
    return fetchUser(userId);
  }

  if (!res.ok) {
    console.warn(`  Failed for ${userId}: ${res.status}`);
    return null;
  }

  return res.json();
}

async function main() {
  console.log(`Fetching current profiles for ${users.length} users...\n`);
  let updated = 0;
  let failed = 0;

  for (let i = 0; i < users.length; i++) {
    const u = users[i];
    process.stdout.write(`[${i + 1}/${users.length}] ${u.name}...`);

    const data = await fetchUser(u.userId);
    if (data) {
      const newAvatar = avatarUrl(data.id, data.avatar, data.discriminator || '0');
      const newName = data.global_name || data.username;
      u.currentAvatarUrl = newAvatar;
      u.currentName = newName;
      u.username = data.username;
      updated++;
      console.log(` -> ${newName} (avatar ${data.avatar ? 'found' : 'default'})`);
    } else {
      failed++;
      console.log(' -> skipped');
    }

    // Small delay to stay well under rate limits
    if (i < users.length - 1) await new Promise(r => setTimeout(r, 300));
  }

  writeFileSync(USERS_PATH, JSON.stringify(users, null, 2));
  console.log(`\nDone! ${updated} updated, ${failed} failed.`);
}

main().catch(console.error);
