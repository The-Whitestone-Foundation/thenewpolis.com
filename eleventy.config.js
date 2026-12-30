import { existsSync, readFileSync } from "fs";
import { execSync } from "child_process";
import markdownIt from "markdown-it";
import markdownItAnchor from "markdown-it-anchor";
import markdownItAttrs from "markdown-it-attrs";
import markdownItFootnote from "markdown-it-footnote";
import tocPlugin from "eleventy-plugin-toc";
import yaml from "js-yaml";

// Use the same author timestamps as Eleventy's "git Last Modified" without a process per page.
function contentDates() {
  const dates = new Map();
  try {
    const history = execSync("git log --no-renames -z --format=%at --name-only -- content", {
      encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"],
    });
    let timestamp;
    for (const entry of history.split("\0")) {
      if (/^\d+$/.test(entry)) {
        timestamp = Number(entry) * 1000;
      } else if (entry) {
        const path = "./" + entry.replace(/^\n/, "");
        if (!dates.has(path)) dates.set(path, timestamp);
      }
    }
  } catch {
    console.warn("Using per-file dates because the Git history could not be read.");
  }
  return dates;
}

export default async function (eleventyConfig) {
  const dates = contentDates();
  // Pages without a date take it from Git. The default is when the file was created on disk,
  // which in a GitHub build is the build time, so every such page changed on every deploy.
  eleventyConfig.addDateParsing(function (date) {
    const file = this.page.inputPath;
    if (date || /\d{4}-\d{2}-\d{2}/.test(file)) return;
    if (dates.has(file)) return new Date(dates.get(file));
    if (existsSync(file)) return "git Last Modified";
  });
  const dataFiles = ["{name}.11tydata.{js}", "{name}.11tydata.{ext}"];
  eleventyConfig.setDataFileNames({ template: dataFiles, directory: dataFiles });
  eleventyConfig.setServerPassthroughCopyBehavior("passthrough");
  // ponytail: don't watch bulky static assets; restart dev after image/doc swaps.
  eleventyConfig.watchIgnores.add("public/images/**");
  eleventyConfig.watchIgnores.add("public/docs/**");

  const metadata = yaml.load(readFileSync("./_data/metadata.yaml", "utf-8")) || {};
  const configuredSiteUrl = String(metadata.url || "").trim().replace(/\/+$/, "");
  const siteTimezone = String(metadata.timezone || "utc");
  const dateFormatCache = new Map();
  const postsCache = new WeakMap();
  const normalizeAuthor = (value) =>
    String(value || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  const getAuthorList = (value) => {
    if (!value) return [];
    if (Array.isArray(value)) {
      return value.map((item) => String(item || "").trim()).filter(Boolean);
    }
    const asString = String(value).trim();
    if (!asString) return [];
    if (asString.includes(",")) {
      return asString.split(",").map((item) => item.trim()).filter(Boolean);
    }
    return [asString];
  };
  const getPrimaryAuthor = (value) => getAuthorList(value)[0] || "";

  const getLatestCommitYear = () => {
    try {
      const latestCommitIso = execSync("git log -1 --format=%cI", {
        encoding: "utf8",
      }).trim();
      return new Intl.DateTimeFormat("en-US", { timeZone: siteTimezone, year: "numeric" }).format(new Date(latestCommitIso));
    } catch {
      return new Intl.DateTimeFormat("en-US", { timeZone: siteTimezone, year: "numeric" }).format(new Date());
    }
  };

  eleventyConfig.addGlobalData("latestCommitYear", getLatestCommitYear);

  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  // ponytail: tiny UTC token replacer covering only the tokens templates use
  // (yyyy/YYYY, MM, dd, MMMM/LLLL); extend if a template ever passes a new token.
  const formatDate = (dateObj, format) => {
    if (!dateObj) return "";
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (Number.isNaN(d.getTime())) return "";
    const cacheKey = `${d.getTime()}|${format}`;
    if (dateFormatCache.has(cacheKey)) {
      return dateFormatCache.get(cacheKey);
    }
    const formatted = format
      .replace(/yyyy|YYYY/g, String(d.getUTCFullYear()))
      .replace(/MMMM|LLLL/g, MONTHS[d.getUTCMonth()])
      .replace(/MM/g, String(d.getUTCMonth() + 1).padStart(2, "0"))
      .replace(/dd/g, String(d.getUTCDate()).padStart(2, "0"));
    dateFormatCache.set(cacheKey, formatted);
    return formatted;
  };

  eleventyConfig.addPlugin(tocPlugin);

  const md = markdownIt({ html: true, breaks: true, linkify: true, typographer: true })
    .use(markdownItAnchor, {
      permalink: markdownItAnchor.permalink.headerLink(),
      permalinkClass: "direct-link",
      permalinkSymbol: "#"
    })
    .use(markdownItAttrs)
    .use(markdownItFootnote);
  eleventyConfig.setLibrary("md", md);

  eleventyConfig.addPassthroughCopy({ "public/css": "css" });
  eleventyConfig.addPassthroughCopy({ "public/images": "images" });
  eleventyConfig.addPassthroughCopy({ "public/docs": "docs" });
  eleventyConfig.addPassthroughCopy({ "public/site.webmanifest": "site.webmanifest" });
  eleventyConfig.addPassthroughCopy({
    "node_modules/@zachleat/heading-anchors/heading-anchors.js": "js/heading-anchors.js"
  });

  eleventyConfig.addFilter("readableDate", (dateObj) => {
    return formatDate(dateObj, "dd LLLL yyyy");
  });

  eleventyConfig.addFilter("date", (dateObj, format) => {
    return formatDate(dateObj, format);
  });

  eleventyConfig.addFilter("htmlDateString", (dateObj) => {
    return formatDate(dateObj, "yyyy-MM-dd");
  });

  eleventyConfig.addFilter("isoDate", (dateObj) => {
    if (!dateObj) return "";
    const d = new Date(dateObj);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  });

  // Nunjucks' builtin trim uses /^\s*|\s*$/g which is quadratic on large
  // whitespace-heavy strings (53s of build time via firehose.njk); native trim is linear.
  eleventyConfig.addNunjucksFilter("trim", (value) => String(value ?? "").trim());

  eleventyConfig.addFilter("urlencode", (value) => {
    return encodeURIComponent(value);
  });

  eleventyConfig.addFilter("baseUrl", (url) => {
    const candidate = String(url || "").trim();
    if (!candidate || candidate === "/") {
      return configuredSiteUrl;
    }
    return candidate.endsWith("/") ? candidate.slice(0, -1) : candidate;
  });

  const siteUrls = new Map();
  eleventyConfig.addFilter("absUrl", (path, base) => {
    if (base === configuredSiteUrl && siteUrls.has(path)) return siteUrls.get(path);
    try {
      const url = new URL(path, base).toString();
      if (base === configuredSiteUrl) siteUrls.set(path, url);
      return url;
    } catch {
      return path;
    }
  });
  eleventyConfig.addDataExtension("yaml", (contents) => yaml.load(contents));
  eleventyConfig.addFilter("limit", (array, limit) => {
    return array.slice(0, limit);
  });

  const authorIndexes = new WeakMap();
  function postsByAuthor(posts) {
    if (authorIndexes.has(posts)) return authorIndexes.get(posts);
    const authorPostMap = new Map();
    posts.forEach((post) => {
      getAuthorList(post.data.author).forEach((authorName) => {
        const normalizedAuthor = normalizeAuthor(authorName);
        if (!normalizedAuthor) return;
        if (!authorPostMap.has(normalizedAuthor)) {
          authorPostMap.set(normalizedAuthor, { name: authorName, posts: [] });
        }
        authorPostMap.get(normalizedAuthor).posts.push(post);
      });
    });
    authorIndexes.set(posts, authorPostMap);
    return authorPostMap;
  }
  eleventyConfig.addFilter("filterByAuthor", (posts, author) =>
    postsByAuthor(posts).get(normalizeAuthor(author))?.posts ?? []
  );
  const profiles = new WeakMap();
  eleventyConfig.addFilter("authorProfile", (pages, slug) => {
    if (!profiles.has(pages)) profiles.set(pages, new Map(pages.map(page => [page.key, page])));
    return profiles.get(pages).get(slug);
  });
  eleventyConfig.addFilter("archiveYears", posts =>
    Object.entries(Object.groupBy(posts, post => post.date.getUTCFullYear())).reverse()
      .map(([year, entries]) => ({
        year, count: entries.length,
        months: Object.values(Object.groupBy(entries, post => post.date.getUTCMonth())).reverse(),
      }))
  );
  eleventyConfig.addFilter("tagLetters", tags =>
    Object.groupBy(tags, tag => /^\d/.test(tag) ? "0-9" : tag[0].toUpperCase())
  );
  eleventyConfig.addFilter("authorList", (author) => getAuthorList(author));
  eleventyConfig.addFilter("primaryAuthor", (author) => getPrimaryAuthor(author));
  eleventyConfig.addFilter("displayTerm", (value) => {
    const text = String(value || "").trim();
    if (!text) return "";
    return text
      .split("-")
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  });
  const tagLinks = new Map();
  const slugify = eleventyConfig.getFilter("slugify");
  const displayTerm = eleventyConfig.getFilter("displayTerm");
  eleventyConfig.addFilter("tagLink", tag => {
    if (!tagLinks.has(tag)) {
      tagLinks.set(tag, { label: displayTerm(tag), url: `/tag/${slugify(tag)}/` });
    }
    return tagLinks.get(tag);
  });

  // The same article appears on many tag pages. Invalidate rendered HTML on watch rebuilds.
  let tagArticles;
  eleventyConfig.on("eleventy.before", () => { tagArticles = new WeakMap(); });
  eleventyConfig.addNunjucksFilter("tagArticle", (post, render) => {
    if (!tagArticles.has(post)) tagArticles.set(post, render(post));
    return tagArticles.get(post);
  });

  eleventyConfig.addFilter("sortByDateDesc", (items = []) => {
    if (!Array.isArray(items)) return [];
    return [...items].sort((a, b) => b.date - a.date);
  });

  eleventyConfig.addFilter("breadcrumbs", (dateObj, title, metadata) => {
    if (!dateObj || !title) return [];
    const yyyy = formatDate(dateObj, "yyyy");
    const MM = formatDate(dateObj, "MM");
    const dd = formatDate(dateObj, "dd");
    return [
      { text: metadata?.title || "The New Polis", url: "/" },
      { text: yyyy, url: `/${yyyy}/` },
      { text: formatDate(dateObj, "MMMM"), url: `/${yyyy}/${MM}/` },
      { text: dd, url: `/${yyyy}/${MM}/${dd}/` },
      { text: title, url: null },
    ];
  });

  const getPosts = (collectionApi) => {
    if (!postsCache.has(collectionApi)) {
      postsCache.set(collectionApi, collectionApi.getFilteredByGlob("content/posts/**/*.md").reverse());
    }
    return postsCache.get(collectionApi);
  };

  eleventyConfig.addCollection("posts", (collectionApi) => {
    return getPosts(collectionApi);
  });

  eleventyConfig.addCollection("conferences", (collectionApi) => {
    return collectionApi.getFilteredByGlob("content/conferences/**/*.md").reverse();
  });

  // Index each post list once instead of scanning it for every archive and count.
  for (const [field, filter] of [["categories", "filterByCategory"], ["tags", "filterByTag"]]) {
    const indexes = new WeakMap();
    function index(posts) {
      if (indexes.has(posts)) return indexes.get(posts);
      const groups = new Map();
      for (const post of posts) {
        for (const term of new Set(post.data[field])) {
          if (!groups.has(term)) groups.set(term, []);
          groups.get(term).push(post);
        }
      }
      indexes.set(posts, groups);
      return groups;
    }
    eleventyConfig.addCollection(field, (api) => [...index(getPosts(api)).keys()].sort());
    eleventyConfig.addFilter(filter, (posts, term) => index(posts).get(term) ?? []);
  }

  eleventyConfig.addCollection("authors", function (collectionApi) {
    const authors = new Set();
    getPosts(collectionApi).forEach((item) => {
      getAuthorList(item.data.author).forEach((author) => authors.add(author));
    });
    return Array.from(authors).sort();
  });

  eleventyConfig.addCollection("sitemapEntries", function (collectionApi) {
    const seenUrls = new Set();
    return collectionApi.getAll().filter((item) => {
      const url = item.url;
      if (!url || typeof url !== "string") return false;
      if (seenUrls.has(url)) return false;
      if (item.data?.eleventyExcludeFromCollections) return false;
      if (item.data?.permalink === false) return false;
      if (item.data?.sitemap === false) return false;
      seenUrls.add(url);
      return true;
    }).sort((a, b) => a.url.localeCompare(b.url, "en"));
  }, { defer: true });

  eleventyConfig.addPassthroughCopy({ "public/admin": "admin" });
  eleventyConfig.addCollection("authorPages", function (collectionApi) {
    const posts = getPosts(collectionApi);
    const authorDocs = collectionApi.getFilteredByGlob("content/authors/*.md");
    const profileByKey = new Map();
    const profileByName = new Map();
    const mergeProfile = (current = {}, incoming = {}) => {
      const merged = { ...current };
      Object.entries(incoming).forEach(([field, value]) => {
        if (value === undefined || value === null) return;
        if (typeof value === "string" && value.trim() === "") return;
        merged[field] = value;
      });
      return merged;
    };

    const upsertProfile = (rawKey, profile = {}) => {
      const normalizedKey = normalizeAuthor(rawKey || profile?.name || "");
      if (!normalizedKey) return;
      const nextProfile = {
        key: normalizedKey,
        name: profile?.name || rawKey,
        bio: profile?.bio,
        image: profile?.image,
        twitter: profile?.twitter,
        website: profile?.website,
        affiliation: profile?.affiliation,
      };
      const byKey = profileByKey.get(normalizedKey);
      const mergedByKey = mergeProfile(byKey, nextProfile);
      profileByKey.set(normalizedKey, mergedByKey);
      const normalizedName = normalizeAuthor(mergedByKey?.name || "");
      if (normalizedName) {
        const byName = profileByName.get(normalizedName);
        profileByName.set(normalizedName, mergeProfile(byName, mergedByKey));
      }
    };

    authorDocs.forEach((entry) => {
      const data = entry?.data || {};
      const keyCandidate = data.slug || data.author || data.title || entry.fileSlug;
      upsertProfile(keyCandidate, {
        name: data.author || data.title || keyCandidate,
        bio: data.bio,
        image: data.image,
        twitter: data.twitter,
        website: data.website,
        affiliation: data.affiliation || data.affilation,
      });
    });

    const authorPostMap = postsByAuthor(posts);

    const allAuthorKeys = new Set([
      ...Array.from(authorPostMap.keys()),
      ...Array.from(profileByKey.keys()),
    ]);

    return Array.from(allAuthorKeys)
      .map((normalizedAuthor) => {
        const data = authorPostMap.get(normalizedAuthor) || { name: "", posts: [] };
        const profile = profileByKey.get(normalizedAuthor) || profileByName.get(normalizedAuthor);
        const key = profile?.key || normalizedAuthor;
        return {
          key,
          name: profile?.name || data.name || key,
          bio: profile?.bio,
          image: profile?.image,
          twitter: profile?.twitter,
          website: profile?.website,
          affiliation: profile?.affiliation,
          posts: data.posts.sort((a, b) => b.date - a.date),
          url: `/authors/${key}/`,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });

}

export const config = {
  dir: {
    input: "content",
    output: "_site",
    includes: "../_includes",
    data: "../_data",
  },
  markdownTemplateEngine: "njk",
  htmlTemplateEngine: "njk",
};
