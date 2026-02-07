import {
  createReadStream,
  writeFileSync,
  mkdirSync,
  readdirSync,
} from "node:fs";
import { createInterface } from "node:readline";
import { join } from "node:path";
import * as cheerio from "cheerio";

const BACKUP_DIR = "backup/main";
const OUTPUT_DIR = "public/data/channels";
const INDEX_PATH = "public/data/channels-index.json";
const GROUPS_PER_PAGE = 50;

function slugify(name) {
  return name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function parseFilename(filename) {
  const match = filename.match(/^(.+?) - (.+?) - (.+?) \[(\d+)\]\.html$/);
  if (!match) return null;
  return {
    serverName: match[1],
    category: match[2],
    channelName: match[3],
    channelId: match[4],
    slug: slugify(match[3]),
  };
}

function parseGroupHtml(html) {
  const $ = cheerio.load(html, null, false);
  const group = { author: null, messages: [] };
  const $containers = $(".chatlog__message-container");

  $containers.each((idx, containerEl) => {
    const $container = $(containerEl);
    const $msg = $container.find(".chatlog__message").first();
    const $primary = $msg.find(".chatlog__message-primary").first();
    const messageId = $container.attr("data-message-id") || "";
    const isPinned = $container.hasClass("chatlog__message-container--pinned");

    if (idx === 0) {
      const $author = $primary
        .find(".chatlog__header .chatlog__author")
        .first();
      const $avatar = $msg.find(".chatlog__avatar").first();
      group.author = {
        name: $author.text().trim() || "Unknown",
        tag: $author.attr("title") || "",
        userId: $author.attr("data-user-id") || "",
        color:
          ($author.attr("style") || "")
            .match(/color:\s*([^;]+)/)?.[1]
            ?.trim() || "#ffffff",
        avatarUrl: $avatar.attr("src") || "",
        isBot: $primary.find(".chatlog__bot-label").length > 0,
      };
    }

    const timestamp =
      $primary
        .find(".chatlog__header .chatlog__timestamp")
        .first()
        .text()
        .trim() || null;
    const $shortTs = $msg.find(".chatlog__short-timestamp").first();
    const shortTimestamp = $shortTs.length ? $shortTs.text().trim() : null;
    const shortTimestampTitle = $shortTs.length
      ? $shortTs.attr("title") || null
      : null;
    const $edited = $primary
      .find(".chatlog__content .chatlog__edited-timestamp")
      .first();
    const editedTimestamp = $edited.length
      ? $edited.attr("title") || $edited.text().trim()
      : null;

    const $content = $primary.find(".chatlog__content").first().clone();
    $content.find(".chatlog__edited-timestamp").remove();
    const contentHtml = $content.html()?.trim() || "";

    let reference = null;
    const $ref = $primary.find(".chatlog__reference").first();
    if ($ref.length) {
      const onclick =
        $ref.find(".chatlog__reference-link").attr("onclick") || "";
      reference = {
        authorName: $ref.find(".chatlog__reference-author").text().trim(),
        authorAvatar: $ref.find(".chatlog__reference-avatar").attr("src") || "",
        contentHtml:
          $ref.find(".chatlog__reference-content").html()?.trim() || "",
        messageId:
          onclick.match(/scrollToMessage\(event,\s*'(\d+)'\)/)?.[1] || "",
      };
    }

    const attachments = [];
    $primary.find(".chatlog__attachment").each((_, el) => {
      const $att = $(el);
      const $media = $att.find(".chatlog__attachment-media");
      const $generic = $att.find(".chatlog__attachment-generic");
      const isSpoiler = $att.hasClass("chatlog__attachment--hidden");
      if ($media.length) {
        const tagName = ($media.get(0)?.tagName || "").toLowerCase();
        attachments.push({
          type: tagName === "video" ? "video" : "image",
          url: $media.attr("src") || "",
          alt: $media.attr("alt") || "",
          isSpoiler,
        });
      } else if ($generic.length) {
        attachments.push({
          type: "file",
          url: $att.find("a").first().attr("href") || "",
          name: $att.find(".chatlog__attachment-generic-name").text().trim(),
          size: $att.find(".chatlog__attachment-generic-size").text().trim(),
          isSpoiler,
        });
      }
    });

    $primary.find(".chatlog__sticker").each((_, el) => {
      const $sticker = $(el);
      const $media = $sticker.find(".chatlog__sticker--media");
      const src = $media.attr("src") || $media.attr("data-source") || "";
      if (src) {
        attachments.push({
          type: "sticker",
          url: src,
          alt: $media.attr("alt") || "Sticker",
          isSpoiler: false,
        });
      }
    });

    const embeds = [];
    $primary.find(".chatlog__embed").each((_, el) => {
      const $embed = $(el);
      const cs = $embed.find(".chatlog__embed-color-pill").attr("style") || "";
      const embed = {
        color: cs.match(/background-color:\s*([^;]+)/)?.[1]?.trim() || null,
        author: null,
        authorIcon: null,
        title: null,
        titleUrl: null,
        description: null,
        fields: [],
        thumbnail: null,
        image: null,
        footer: null,
        footerIcon: null,
      };
      const $au = $embed.find(".chatlog__embed-author");
      if ($au.length) {
        embed.author = $au.text().trim();
        embed.authorIcon =
          $embed.find(".chatlog__embed-author-icon").attr("src") || null;
      }
      const $ti = $embed.find(".chatlog__embed-title");
      if ($ti.length) {
        embed.title = $ti.text().trim();
        embed.titleUrl = $ti.find("a").first().attr("href") || null;
      }
      const $de = $embed.find(".chatlog__embed-description");
      if ($de.length) embed.description = $de.html()?.trim() || null;
      $embed.find(".chatlog__embed-field").each((_, fEl) => {
        const $f = $(fEl);
        embed.fields.push({
          name: $f.find(".chatlog__embed-field-name").text().trim(),
          value: $f.find(".chatlog__embed-field-value").html()?.trim() || "",
          inline: $f.hasClass("chatlog__embed-field--inline"),
        });
      });
      const $th = $embed.find(".chatlog__embed-thumbnail");
      if ($th.length)
        embed.thumbnail = $th.is("img")
          ? $th.attr("src")
          : $th.find("img").attr("src") || null;
      const $im = $embed.find(".chatlog__embed-image");
      if ($im.length)
        embed.image = $im.is("img")
          ? $im.attr("src")
          : $im.find("img").attr("src") || null;
      const $ft = $embed.find(".chatlog__embed-footer-text");
      if ($ft.length) embed.footer = $ft.text().trim();
      embed.footerIcon =
        $embed.find(".chatlog__embed-footer-icon").attr("src") || null;
      embeds.push(embed);
    });

    const reactions = [];
    $primary.find(".chatlog__reaction").each((_, el) => {
      const $r = $(el);
      const $e = $r.find(".chatlog__emoji");
      reactions.push({
        emoji: {
          name: $r.attr("title") || $e.attr("alt") || "",
          imageUrl: $e.attr("src") || "",
          isCustom: ($e.attr("src") || "").includes("cdn.discordapp.com"),
        },
        count:
          parseInt($r.find(".chatlog__reaction-count").text().trim(), 10) || 0,
      });
    });

    group.messages.push({
      id: messageId,
      timestamp,
      shortTimestamp,
      shortTimestampTitle,
      editedTimestamp,
      contentHtml,
      reference,
      attachments,
      embeds,
      reactions,
      isPinned,
    });
  });

  if (group.author && group.messages.length > 0) return group;
  return null;
}

async function parseChannelStream(filePath, meta, users) {
  const rl = createInterface({
    input: createReadStream(filePath, { encoding: "utf-8" }),
    crlfDelay: Infinity,
  });

  const dir = join(OUTPUT_DIR, meta.slug);
  mkdirSync(dir, { recursive: true });

  let guildIcon = "";
  let inGroup = false;
  let groupDepth = 0;
  let groupBuffer = [];
  let currentPageGroups = [];
  let pageNumber = 1;
  let totalMessages = 0;
  let lineCount = 0;

  for await (const line of rl) {
    lineCount++;

    // Guild icon from preamble (only in first 800 lines)
    if (
      lineCount < 800 &&
      !guildIcon &&
      line.includes("preamble__guild-icon")
    ) {
      const match = line.match(/src="([^"]+)"/);
      if (match) guildIcon = match[1];
    }

    // Detect message group start
    if (!inGroup && line.includes('<div class="chatlog__message-group">')) {
      inGroup = true;
      groupDepth = 0;
      groupBuffer = [];
    }

    if (inGroup) {
      groupBuffer.push(line);

      // Track div nesting depth
      const opens = (line.match(/<div[\s>]/g) || []).length;
      const closes = (line.match(/<\/div>/g) || []).length;
      groupDepth += opens - closes;

      if (groupDepth <= 0) {
        // Group complete - parse it
        const group = parseGroupHtml(groupBuffer.join("\n"));
        if (group) {
          totalMessages += group.messages.length;
          currentPageGroups.push(group);

          // Track user with latest avatar
          const a = group.author;
          if (a.userId) {
            const existing = users.get(a.userId);
            users.set(a.userId, {
              userId: a.userId,
              name: a.name,
              tag: a.tag,
              avatarUrl: a.avatarUrl,
              color: a.color,
              isBot: a.isBot,
              messageCount:
                (existing ? existing.messageCount : 0) + group.messages.length,
            });
          }

          if (currentPageGroups.length >= GROUPS_PER_PAGE) {
            writeFileSync(
              join(dir, `page-${pageNumber}.json`),
              JSON.stringify({
                page: pageNumber,
                messageGroups: currentPageGroups,
              }),
            );
            if (pageNumber % 100 === 0)
              process.stdout.write(`    page ${pageNumber}...\r`);
            pageNumber++;
            currentPageGroups = [];
          }
        }
        inGroup = false;
        groupBuffer = [];
      }
    }
  }

  // Write remaining groups
  if (currentPageGroups.length > 0) {
    writeFileSync(
      join(dir, `page-${pageNumber}.json`),
      JSON.stringify({ page: pageNumber, messageGroups: currentPageGroups }),
    );
  }

  const totalPages =
    currentPageGroups.length > 0 ? pageNumber : Math.max(1, pageNumber - 1);

  // Handle empty channels
  if (totalMessages === 0) {
    writeFileSync(
      join(dir, "page-1.json"),
      JSON.stringify({ page: 1, messageGroups: [] }),
    );
    return { guildIcon, messageCount: 0, totalPages: 1 };
  }

  return { guildIcon, messageCount: totalMessages, totalPages };
}

async function main() {
  console.log("Parsing Discord channel backups...\n");
  const files = readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".html"));

  mkdirSync(OUTPUT_DIR, { recursive: true });
  mkdirSync("public/data", { recursive: true });

  const categories = {};
  const users = new Map();
  let serverName = "";
  let guildIcon = "";

  for (const file of files) {
    const meta = parseFilename(file);
    if (!meta) {
      console.warn(`Skipping: ${file}`);
      continue;
    }

    const start = Date.now();
    console.log(`Parsing: ${meta.category} / ${meta.channelName}`);
    const result = await parseChannelStream(
      join(BACKUP_DIR, file),
      meta,
      users,
    );
    const elapsed = ((Date.now() - start) / 1000).toFixed(1);

    if (!serverName) serverName = meta.serverName;
    if (!guildIcon && result.guildIcon) guildIcon = result.guildIcon;

    if (!categories[meta.category]) categories[meta.category] = [];
    categories[meta.category].push({
      slug: meta.slug,
      name: meta.channelName,
      id: meta.channelId,
      totalPages: result.totalPages,
      messageCount: result.messageCount,
      isNsfw: meta.category.toLowerCase() === "nsfw",
    });

    console.log(
      `  -> ${result.messageCount} messages, ${result.totalPages} pages (${elapsed}s)`,
    );
  }

  // Build index with category ordering
  const order = ["Text", "Geral", "Outros", "nsfw"];
  const sorted = order
    .filter((c) => categories[c])
    .map((c) => ({
      name: c,
      channels: categories[c].sort((a, b) => a.name.localeCompare(b.name)),
    }));
  for (const [name, chs] of Object.entries(categories)) {
    if (!order.includes(name)) {
      sorted.push({
        name,
        channels: chs.sort((a, b) => a.name.localeCompare(b.name)),
      });
    }
  }

  const index = { serverName, guildIcon, categories: sorted };
  writeFileSync(INDEX_PATH, JSON.stringify(index, null, 2));

  // Write users roster sorted by message count descending
  const usersList = [...users.values()].sort(
    (a, b) => b.messageCount - a.messageCount,
  );
  writeFileSync(
    join("public/data", "users.json"),
    JSON.stringify(usersList, null, 2),
  );

  const total = sorted
    .flatMap((c) => c.channels)
    .reduce((s, ch) => s + ch.messageCount, 0);
  console.log(
    `\nDone! ${files.length} channels, ${total} total messages, ${usersList.length} unique users.`,
  );
}

main().catch(console.error);
