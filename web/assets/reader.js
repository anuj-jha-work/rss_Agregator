const $ = (selector) => document.querySelector(selector);
function appData(path, fallback) {
  return fetch(path).then((response) => response.ok ? response.json() : fallback).catch(() => fallback);
}

const [publishers, { liveWorkspaces }] = await Promise.all([
  appData("/assets/publishers.json", []),
  appData("/app-config", { liveWorkspaces: false }),
]);
const defaults = { theme: "light", spacing: "roomy", summaries: true };
const pageSize = 12;
const pages = ["today", "saved", "sources", "guide", "appearance", "maker"];
const publisherPageSize = 8;
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
const demoFeeds = [
  { id: "independent", name: "The Creative Independent", url: "https://thecreativeindependent.com/" },
  { id: "go", name: "The Go Blog", url: "https://go.dev/blog/" },
  { id: "guardian", name: "The Guardian", url: "https://www.theguardian.com/international" },
  { id: "webdev", name: "web.dev", url: "https://web.dev/blog" },
];
const demoArticles = [
  ["independent", "Making time for creative work", "Artists and writers share how they make space for creative work in their everyday lives.", "", "https://thecreativeindependent.com/focus/making-time-for-creative-work/"],
  ["go", "A practical guide to Go pipelines", "How to move work through a chain of stages, coordinate goroutines and stop a pipeline early.", "2014-03-13", "https://go.dev/blog/pipelines"],
  ["guardian", "A daily walk in any weather", "Readers share what they notice and enjoy when a walk becomes part of their daily routine.", "2025-04-04", "https://www.theguardian.com/lifeandstyle/2025/apr/04/a-daily-walk-in-any-weather-can-work-wonders-on-body-and-mind"],
  ["independent", "On daily time", "A writer reflects on finding a rhythm for writing alongside a day job.", "", "https://thecreativeindependent.com/approaches/on-daily-time/"],
  ["go", "Contexts and cancellation in Go", "A close look at how Go services pass deadlines and cancellation signals between goroutines.", "2014-07-29", "https://go.dev/blog/context"],
  ["webdev", "Designing for reduced motion", "How to respect a reader’s motion preferences while keeping the interface usable.", "2019-03-11", "https://web.dev/articles/prefers-reduced-motion"],
].map(([feed_id, title, description, published_at, url], index) => ({
  id: "demo-" + index, feed_id, title, description, published_at, url,
}));
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function stored(key, fallback, storage = localStorage) {
  try {
    return JSON.parse(storage.getItem("stillfeed:" + key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key, value, storage = localStorage) {
  try {
    if (value === null) storage.removeItem("stillfeed:" + key);
    else storage.setItem("stillfeed:" + key, JSON.stringify(value));
  } catch {
    // The reader can run with in-memory state if storage is disabled.
  }
}

const state = {
  user: null, feeds: [], follows: [], posts: [], more: false, filter: "all", feed: "",
  search: "", page: "today", offset: 0, appearances: { ...defaults, ...stored("appearance", {}) },
  library: { read: {}, saved: {} }, request: null,
  region: "all", publisherLimit: publisherPageSize, pendingPublisher: null, subscribing: false,
};

function libraryKey() {
  return "library:" + (state.user?.id ?? "demo");
}

function demoWorkspace() {
  state.user = null;
  state.feeds = demoFeeds;
  state.follows = stored("demo-feeds", demoFeeds.slice(0, 3).map(({ id }) => id))
    .map((id) => ({ id, feed_id: id }));
}

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function action(label, name, className, id) {
  const button = node("button", className, label);
  button.type = "button";
  button.dataset.action = name;
  if (id) button.dataset.id = id;
  return button;
}

function badge(name) {
  const initial = Array.from(name.trim())[0] ?? "?";
  const element = node("span", "feed-badge", initial.toUpperCase());
  element.dataset.tint = initial.codePointAt(0) % 4;
  element.setAttribute("aria-hidden", "true");
  return element;
}

function setStatus(element, text = "") {
  element.textContent = text;
  element.hidden = !text;
}

let toastTimer;
function toast(text) {
  clearTimeout(toastTimer);
  setStatus($("#toast"), text);
  toastTimer = setTimeout(() => setStatus($("#toast")), 4200);
}

async function api(path, { key = state.user?.api_key, body, method = "GET", signal } = {}) {
  const headers = {};
  if (key) headers.Authorization = "Apikey " + key;
  if (body) headers["Content-Type"] = "application/json";
  let response;
  try {
    response = await fetch("/v1" + path, {
      method, signal, headers, body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("Could not reach Stillfeed. Please try again.");
  }
  if (response.status === 404) {
    throw new Error("Start Stillfeed with PostgreSQL to use a live workspace.");
  }
  if (!response.ok) throw new Error("The request failed. Check your details and try again.");
  return response.json();
}

function byID(id) {
  return state.feeds.find((feed) => feed.id === id);
}

function followedFeeds() {
  const followed = new Set(state.follows.map((follow) => follow.feed_id));
  return state.feeds.filter((feed) => followed.has(feed.id));
}

function safeURL(value) {
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    return null;
  }
  return null;
}

function feedForURL(url) {
  return state.feeds.find((feed) => safeURL(feed.url) === url);
}

function plainText(description = "") {
  const template = document.createElement("template");
  let text = description ?? "";
  for (let pass = 0; pass < 2; pass++) {
    template.innerHTML = text;
    template.content.querySelectorAll("script, style, template").forEach((element) => element.remove());
    template.content.querySelectorAll("br, p, div, li").forEach((element) => element.after(" "));
    const decoded = template.content.textContent;
    if (decoded === text || !/<\/?[a-z][^>]*>/i.test(decoded)) {
      text = decoded;
      break;
    }
    text = decoded;
  }
  return text.trim().replace(/\s+/g, " ");
}

function matches(post, query) {
  return [post.title, plainText(post.description)].some(
    (value) => value.toLowerCase().includes(query.toLowerCase()),
  );
}

function articleRow(post) {
  const read = Boolean(state.library.read[post.id]);
  const saved = Boolean(state.library.saved[post.id]);
  const feedName = byID(post.feed_id)?.name ?? post.feedName ?? "RSS article";
  const row = node("article", read ? "article-row is-read" : "article-row");
  const body = node("div");
  const date = new Date(post.published_at);
  const dateLabel = Number.isNaN(date.valueOf()) ? "" : " · " + dateFormat.format(date);
  body.append(node("p", "article-meta", feedName + dateLabel));
  const destination = safeURL(post.url);
  const title = node(destination ? "a" : "h3", "article-title", post.title || "Untitled article");
  if (destination) {
    title.href = destination;
    title.target = "_blank";
    title.rel = "noopener noreferrer";
    title.addEventListener("click", () => setTimeout(() => updateLibrary("read", post, true), 0));
  }
  body.append(title);
  const summary = plainText(post.description);
  if (summary) body.append(node("p", "article-summary", summary));

  const actions = node("div", "article-actions");
  const readButton = action("✓", "read", "icon-button", post.id);
  const saveButton = action(saved ? "♥" : "♡", "save", "icon-button", post.id);
  readButton.title = "Mark as read";
  saveButton.title = "Save article";
  readButton.setAttribute("aria-label", "Mark as read");
  saveButton.setAttribute("aria-label", "Save article");
  readButton.setAttribute("aria-pressed", read);
  saveButton.setAttribute("aria-pressed", saved);
  actions.append(readButton, saveButton);
  row.append(badge(feedName), body, actions);
  return row;
}

function renderArticles() {
  const focused = document.activeElement;
  const saved = Object.values(state.library.saved).reverse();
  for (const [selector, list, empty] of [
    ["#article-list", state.posts.filter((post) => state.filter === "all" || !state.library.read[post.id]),
      state.search ? "No articles match this search." :
        state.filter === "unread" ? "No unread articles in this view." :
          state.follows.length ? "No articles yet. New feeds can take a minute to sync." : "Follow a source to start reading."],
    ["#saved-list", state.user ? saved : saved.map((post) => demoArticles.find(({ id }) => id === post.id) ?? post),
      "Save an article from Today to keep it here."],
  ]) {
    $(selector).replaceChildren(...(list.length ? list.map(articleRow) : [node("p", "empty", empty)]));
  }
  if (focused?.classList.contains("icon-button")) {
    const list = state.page === "saved" ? "#saved-list" : "#article-list";
    [...$(list).querySelectorAll(".icon-button")].find((button) =>
      button.dataset.id === focused.dataset.id && button.dataset.action === focused.dataset.action)?.focus();
  }
  $("#load-more").hidden = !state.more;
  $("#load-more").disabled = Boolean(state.request);
  $("#saved-count").textContent = Object.keys(state.library.saved).length;
  $("#read-count").textContent = Object.keys(state.library.read).length;
  document.querySelectorAll("[data-filter]").forEach((button) =>
    button.setAttribute("aria-pressed", button.dataset.filter === state.filter));
}

function renderSources() {
  const followed = followedFeeds();
  if (!followed.some(({ id }) => id === state.feed)) state.feed = "";
  const select = $("#feed-filter");
  select.replaceChildren(new Option("All sources", ""), ...followed.map(({ name, id }) => new Option(name, id)));
  select.value = state.feed;
  $("#feed-count").textContent = followed.length;
  const rail = $("#sidebar-feeds");
  rail.replaceChildren(...followed.map(({ name, id }) => {
    const button = action("", "filter-feed", "rail-feed", id);
    button.append(badge(name), node("span", "feed-label", name));
    return button;
  }));
  if (!followed.length) rail.append(node("p", "rail-empty", "No follows yet."));

  const directory = $("#source-list");
  directory.replaceChildren(...state.feeds.map((feed) => {
    const row = node("div", "source-row");
    const body = node("div");
    body.append(node("h3", "article-title", feed.name), node("p", "", feed.url));
    const follow = state.follows.find(({ feed_id }) => feed_id === feed.id);
    const button = action(follow ? "Unfollow" : "Follow", "toggle-feed", "button secondary small", feed.id);
    button.setAttribute("aria-label", button.textContent + " " + feed.name);
    row.append(badge(feed.name), body, button);
    return row;
  }));
  if (!state.feeds.length) directory.append(node("p", "empty", "The directory is empty. Add a feed above."));

  $("#source-form").hidden = !state.user;
  $("#source-connect").hidden = !liveWorkspaces || Boolean(state.user);
  $("#source-note").textContent = state.user
    ? "Paste a public feed URL to add it to your reading list."
    : liveWorkspaces
      ? "Connect your workspace to add a feed by URL. You can follow sample feeds below."
      : "This demo offers live previews for published feeds and sample articles for trying the reader.";
  renderPublishers();
}

function renderPublishers() {
  const query = $("#publisher-search").value.trim().toLowerCase();
  const matches = publishers.filter((publisher) => {
    const searchable = [publisher.name, publisher.region, publisher.language, publisher.topic, publisher.url, publisher.page];
    return (state.region === "all" || state.region === publisher.region) &&
      query.split(/\s+/).every((word) => searchable.some((value) => value?.toLowerCase().includes(word)));
  });
  let ordered = matches;
  if (state.region === "all" && !query) {
    const india = matches.filter((publisher) => publisher.region === "India");
    const world = matches.filter((publisher) => publisher.region === "World");
    const featured = publisherPageSize / 2;
    ordered = [...india.slice(0, featured), ...world.slice(0, featured), ...india.slice(featured), ...world.slice(featured)];
  }
  const visible = ordered.slice(0, state.publisherLimit);
  const list = $("#publisher-list");
  list.replaceChildren(...visible.map((publisher) => {
    const { name, region, language, topic, url, page, id } = publisher;
    const card = node("article", "panel publisher-card");
    const heading = node("div", "publisher-name");
    const details = node("div");
    details.append(node("h3", "", name), node("p", "", [region, language, topic].join(" · ")));
    heading.append(badge(name), details);
    const actions = node("div", "publisher-actions");
    const link = node("a", "", url ? "Feed URL" : "Publisher RSS page");
    link.href = url || page;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.setAttribute("aria-label", link.textContent + " for " + name);
    actions.append(link);
    if (url) {
      const preview = action("Preview", "preview-publisher", "button primary small", id);
      preview.setAttribute("aria-label", "Preview " + name);
      actions.append(preview);
      if (liveWorkspaces) {
        const feed = state.user ? feedForURL(safeURL(url)) : null;
        const followed = feed && state.follows.some(({ feed_id }) => feed_id === feed.id);
        const button = action(followed ? "Following" : "Follow", "follow-publisher", "button secondary small", id);
        button.setAttribute("aria-label", button.textContent + " " + name);
        button.disabled = Boolean(followed);
        actions.append(button);
      }
    }
    card.append(heading, actions);
    return card;
  }));
  if (!matches.length) {
    list.append(node("p", "panel empty", "No publishers match. Try a different search or use the RSS guide to find another source."));
  }
  $("#publisher-count").textContent = matches.length > visible.length
    ? "Showing " + visible.length + " of " + matches.length + " publishers"
    : matches.length + (matches.length === 1 ? " publisher" : " publishers");
  $("#publisher-more").hidden = matches.length <= visible.length;
  document.querySelectorAll("[data-region]").forEach((button) =>
    button.setAttribute("aria-pressed", button.dataset.region === state.region));
}

function renderWorkspace() {
  const name = state.user?.name || "Demo workspace";
  $("#workspace-title").textContent = name;
  $("#workspace-avatar").textContent = Array.from(name)[0].toUpperCase();
  $("#workspace-caption").textContent = state.user ? "Live workspace" : "Sample articles";
  $(".account-button").hidden = !liveWorkspaces;
  $(".account-button").textContent = state.user ? "Workspace" : "Connect workspace";
  $("#account-title").textContent = state.user ? "Your workspace" : "Connect your workspace";
  $("#account-content").hidden = Boolean(state.user);
  $("#connected-content").hidden = !state.user;
  $("#account-key").value = state.user?.api_key ?? "";
  $("#account-key").type = "password";
  $('[data-action="show-key"]').textContent = "Show";
  renderSources();
}

function renderPage() {
  const requested = location.hash.slice(1);
  if (requested === "content") return;
  const previous = state.page;
  state.page = requested === "add-source" ? "sources" : pages.includes(requested) ? requested : "today";
  document.querySelectorAll("[data-view]").forEach((page) => page.hidden = page.dataset.view !== state.page);
  document.querySelectorAll("[data-page]").forEach((link) => {
    if (link.dataset.page === state.page || (link.dataset.page === "sources" && state.page === "guide")) {
      link.setAttribute("aria-current", "page");
    }
    else link.removeAttribute("aria-current");
  });
  if (requested === "add-source") {
    $("#source-title").focus({ preventScroll: true });
    $(".source-entry").scrollIntoView({ block: "start" });
  } else if (previous !== state.page || requested === "sources") {
    window.scrollTo(0, 0);
    $("#content").focus({ preventScroll: true });
  }
}

function applyAppearance() {
  const { theme, spacing, summaries } = state.appearances;
  document.documentElement.dataset.theme = theme === "system" ? (systemTheme.matches ? "dark" : "light") : theme;
  document.documentElement.dataset.spacing = spacing;
  document.documentElement.dataset.summaries = summaries;
  document.querySelectorAll(".preferences input[type=radio]").forEach((input) =>
    input.checked = state.appearances[input.name] === input.value);
  $("#summaries").checked = summaries;
}

function updateLibrary(type, post, on) {
  const bucket = state.library[type];
  if (on) bucket[post.id] = type === "saved" ? { ...post, feedName: byID(post.feed_id)?.name ?? post.feedName } : true;
  else delete bucket[post.id];
  store(libraryKey(), state.library);
  renderArticles();
  if (type === "saved") toast(on ? "Saved to your library." : "Removed from saved articles.");
}

async function loadArticles(append = false) {
  state.request?.abort();
  const status = $("#reading-status");
  if (!state.user) {
    state.request = null;
    state.more = false;
    state.posts = demoArticles.filter((post) => state.follows.some((follow) => follow.feed_id === post.feed_id)
      && (!state.feed || state.feed === post.feed_id) && matches(post, state.search));
    setStatus(status);
    renderArticles();
    return;
  }

  const controller = new AbortController();
  state.request = controller;
  if (!append) {
    state.offset = 0;
    state.posts = [];
    state.more = false;
  }
  setStatus(status, "Loading articles…");
  renderArticles();
  const params = new URLSearchParams({ limit: pageSize + 1, offset: state.offset });
  if (state.search) params.set("q", state.search);
  if (state.feed) params.set("feed_id", state.feed);
  try {
    const rows = await api("/posts?" + params, { signal: controller.signal });
    if (state.request !== controller) return;
    const next = rows.slice(0, pageSize);
    const seen = new Set(state.posts.map(({ id }) => id));
    state.posts.push(...next.filter(({ id }) => !seen.has(id)));
    state.offset += next.length;
    state.more = rows.length > pageSize;
    setStatus(status);
  } catch (error) {
    if (state.request === controller && error.name !== "AbortError") setStatus(status, error.message);
  } finally {
    if (state.request === controller) {
      state.request = null;
      renderArticles();
    }
  }
}

async function updateDirectory() {
  const user = state.user;
  const [feeds, follows] = await Promise.all([api("/feeds"), api("/feed_follows")]);
  if (state.user !== user) return;
  state.feeds = feeds;
  state.follows = follows;
  renderSources();
}

async function connect(user) {
  const options = { key: user.api_key };
  const [feeds, follows] = await Promise.all([api("/feeds", options), api("/feed_follows", options)]);
  state.user = user;
  state.feeds = feeds;
  state.follows = follows;
  state.feed = "";
  state.library = stored(libraryKey(), { read: {}, saved: {} });
  store("session", { key: user.api_key }, sessionStorage);
  renderWorkspace();
  if (state.pendingPublisher) {
    const { name, url } = state.pendingPublisher;
    state.pendingPublisher = null;
    const form = $("#source-form");
    form.elements.name.value = name;
    form.elements.url.value = url;
    $("#source-note").textContent = "Your publisher is ready to add. Select Follow feed to subscribe.";
    location.hash = "add-source";
    renderPage();
  }
  await loadArticles();
}

async function toggleFeed(id) {
  const follow = state.follows.find(({ feed_id }) => feed_id === id);
  if (state.user) {
    if (follow) await api("/feed_follows/" + follow.id, { method: "DELETE" });
    else await api("/feed_follows", { method: "POST", body: { feed_id: id } });
    await updateDirectory();
  } else {
    if (follow) state.follows = state.follows.filter(({ feed_id }) => feed_id !== id);
    else state.follows.push({ id, feed_id: id });
    store("demo-feeds", state.follows.map(({ feed_id }) => feed_id));
    renderSources();
  }
  await loadArticles();
  toast(follow ? "Feed unfollowed." : "Feed added to your reading.");
}

async function submit(form, work, onError = (error) => toast(error.message)) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await work(new FormData(form));
  } catch (error) {
    onError(error);
  } finally {
    button.disabled = false;
  }
}

async function subscribe(name, url) {
  if (state.subscribing) throw new Error("Wait for the current feed to finish adding.");
  state.subscribing = true;
  try {
    let feed = feedForURL(url);
    if (!feed) {
      try {
        feed = await api("/feeds", { method: "POST", body: { name, url } });
      } catch (error) {
        await updateDirectory();
        feed = feedForURL(url);
        if (!feed) throw error;
      }
    }
    if (state.follows.some(({ feed_id }) => feed_id === feed.id)) {
      toast("You already follow this feed.");
      return;
    }
    try {
      await api("/feed_follows", { method: "POST", body: { feed_id: feed.id } });
    } catch (error) {
      await updateDirectory();
      if (!state.follows.some(({ feed_id }) => feed_id === feed.id)) throw error;
    }
    await updateDirectory();
    await loadArticles();
    toast("Feed added to your reading.");
  } finally {
    state.subscribing = false;
  }
}

$("#source-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  submit(form, async (data) => {
    const name = data.get("name").trim();
    const url = safeURL(data.get("url").trim());
    if (!name || !url) throw new Error("Enter a feed name and a public HTTP or HTTPS URL.");
    await subscribe(name, url);
    form.reset();
  });
});

const dialog = $("#account-dialog");
const accountError = $("#account-error");
const previewDialog = $("#publisher-preview-dialog");
let previewRequest;

previewDialog.addEventListener("close", () => previewRequest?.abort());

async function previewPublisher(id) {
  const publisher = publishers.find((item) => item.id === id);
  if (!publisher?.url) return;
  previewRequest?.abort();
  const request = new AbortController();
  previewRequest = request;
  const status = $("#publisher-preview-status");
  const list = $("#publisher-preview-items");
  $("#publisher-preview-title").textContent = publisher.name;
  setStatus(status, "Loading latest headlines…");
  list.replaceChildren();
  previewDialog.showModal();
  try {
    const response = await fetch("/publisher-preview/" + id, { signal: request.signal });
    if (!response.ok) throw new Error("This publisher’s feed couldn’t be loaded right now. Try again later.");
    const items = (await response.json()) ?? [];
    if (request.signal.aborted) return;
    for (const item of items) {
      const url = safeURL(item.Link);
      const title = plainText(item.Title) || "Untitled article";
      const row = node("li");
      const headline = node(url ? "a" : "span", "", title);
      if (url) {
        headline.href = url;
        headline.target = "_blank";
        headline.rel = "noopener noreferrer";
      }
      row.append(headline);
      list.append(row);
    }
    setStatus(status, items.length ? "" : "This feed currently has no articles.");
  } catch (error) {
    if (!request.signal.aborted) setStatus(status, error.message);
  }
}

function openAccount() {
  setStatus(accountError);
  renderWorkspace();
  dialog.showModal();
}

dialog.addEventListener("close", () => { state.pendingPublisher = null; });

$("#create-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setStatus(accountError);
  submit(form, async (data) => {
    const name = data.get("name").trim();
    if (!name) throw new Error("Please enter your name.");
    const user = await api("/users", { method: "POST", body: { name } });
    try {
      await connect(user);
    } catch (error) {
      store("session", { key: user.api_key }, sessionStorage);
      $("#connect-form").elements.key.value = user.api_key;
      throw new Error("Workspace created. Select Sign in to finish connecting.");
    }
    form.reset();
    toast("Workspace created.");
  }, (error) => setStatus(accountError, error.message));
});

$("#connect-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  setStatus(accountError);
  submit(form, async (data) => {
    const key = data.get("key").trim();
    if (!key) throw new Error("Enter your API key to sign in.");
    const user = await api("/users", { key });
    await connect(user);
    form.reset();
    dialog.close();
    toast("Workspace connected.");
  }, (error) => setStatus(accountError, error.message));
});

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-action], [data-filter], [data-region]");
  if (!button) return;
  if (button.dataset.region) {
    state.region = button.dataset.region;
    state.publisherLimit = publisherPageSize;
    renderPublishers();
    return;
  }
  if (button.dataset.filter) {
    state.filter = button.dataset.filter;
    renderArticles();
    return;
  }
  const { action: name, id } = button.dataset;
  switch (name) {
    case "account":
      openAccount();
      break;
    case "more-publishers":
      state.publisherLimit += publisherPageSize;
      renderPublishers();
      break;
    case "preview-publisher":
      await previewPublisher(id);
      break;
    case "follow-publisher": {
      const publisher = publishers.find((item) => item.id === id);
      if (!publisher?.url) break;
      if (!state.user) {
        state.pendingPublisher = publisher;
        openAccount();
        break;
      }
      button.disabled = true;
      try {
        await subscribe(publisher.name, safeURL(publisher.url));
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
      break;
    }
    case "close":
      dialog.close();
      break;
    case "disconnect":
      store("session", null, sessionStorage);
      demoWorkspace();
      state.feed = "";
      state.library = stored(libraryKey(), { read: {}, saved: {} });
      renderWorkspace();
      await loadArticles();
      dialog.close();
      toast("Switched to demo.");
      break;
    case "show-key": {
      const key = $("#account-key");
      key.type = key.type === "password" ? "text" : "password";
      button.textContent = key.type === "password" ? "Show" : "Hide";
      break;
    }
    case "more":
      await loadArticles(true);
      break;
    case "refresh":
      await loadArticles();
      break;
    case "filter-feed":
      state.feed = id;
      $("#feed-filter").value = id;
      location.hash = "today";
      await loadArticles();
      break;
    case "toggle-feed":
      button.disabled = true;
      try {
        await toggleFeed(id);
      } catch (error) {
        toast(error.message);
      } finally {
        button.disabled = false;
      }
      break;
    case "read":
    case "save": {
      const post = state.posts.find((item) => item.id === id) ?? state.library.saved[id];
      const type = name === "read" ? "read" : "saved";
      if (post) updateLibrary(type, post, !state.library[type][id]);
      break;
    }
    case "reset":
      state.appearances = { ...defaults };
      store("appearance", state.appearances);
      applyAppearance();
      break;
  }
});

$("#feed-filter").addEventListener("change", (event) => {
  state.feed = event.target.value;
  loadArticles();
});

$("#publisher-search").addEventListener("input", () => {
  state.publisherLimit = publisherPageSize;
  renderPublishers();
});

$("#find-feed-form").addEventListener("submit", (event) => {
  const text = $("#find-feed-input").value.trim();
  if (!text) {
    event.preventDefault();
    return;
  }
  const url = safeURL(text.includes("://") ? text : "https://" + text);
  const host = url && new URL(url).hostname;
  event.currentTarget.elements.q.value = host && host.includes(".") ? "site:" + host + " RSS feed" : text + " RSS feed";
});

let searchTimer;
function searchArticles() {
  clearTimeout(searchTimer);
  state.search = $("#search").value.trim();
  loadArticles();
}

$("#search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  if (state.page === "today") searchTimer = setTimeout(searchArticles, 230);
});

$("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  location.hash = "today";
  searchArticles();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey
      && !dialog.open && !event.target.closest?.("input, textarea, select, [contenteditable]")) {
    event.preventDefault();
    $("#search").focus();
  }
});

$(".preferences").addEventListener("change", (event) => {
  const input = event.target;
  if (input.type === "checkbox") state.appearances.summaries = input.checked;
  else state.appearances[input.name] = input.value;
  store("appearance", state.appearances);
  applyAppearance();
});

systemTheme.addEventListener("change", applyAppearance);
window.addEventListener("hashchange", renderPage);
applyAppearance();
demoWorkspace();
state.library = stored(libraryKey(), { read: {}, saved: {} });
renderWorkspace();
renderPage();
loadArticles();

const session = stored("session", null, sessionStorage);
if (liveWorkspaces && session?.key) {
  api("/users", { key: session.key }).then(connect).catch(() => {
    toast("Live workspace is unavailable. You can reconnect from workspace settings.");
  });
}
