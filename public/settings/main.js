const ui = {
  error: document.getElementById("error"),
  state: document.getElementById("save-state"),
  setup: document.getElementById("setup-fields"),
  layout: document.getElementById("layout-fields"),
  tokens: document.getElementById("token-fields"),
  keys: document.getElementById("key-fields"),
  filter: document.getElementById("token-filter"),
  save: document.getElementById("save"),
  revert: document.getElementById("revert"),
  toast: document.getElementById("toast"),
};

const TOAST_MS = 2500;

let snapshot;
let draft;
let savedDraft;
let toastTimer;
let previewTimer;
let savedRevision = 0;
let latestPreview = 0;
let styleRevision = 0;
let saveDisabled = null;
const setupTouched = new Set();

const by = (tag, className, text) => {
  const node = document.createElement(tag);

  if (className) node.className = className;

  if (text !== undefined) node.textContent = text;

  return node;
};

async function request(path, body) {
  const options = {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
  };

  if (body !== undefined) {
    options.headers = { "content-type": "application/json" };
    options.body = JSON.stringify(body);
  }

  const response = await fetch(path, options);

  const data = await response.json();

  if (!response.ok) throw new Error(data.error ?? response.statusText);

  return data;
}

function setError(error) {
  ui.error.textContent = error instanceof Error ? error.message : "";
}

function setState(text, warning = false) {
  ui.state.textContent = text;
  ui.state.classList.toggle("is-warning", warning);
}

// Every draft field exists from the start, so key order matches the saved copy.
const isDirty = () => JSON.stringify(draft) !== JSON.stringify(savedDraft);

function showDirty() {
  const dirty = isDirty();
  ui.save.disabled = !dirty;
  ui.revert.disabled = !dirty;
  setState(dirty ? "Unsaved changes" : "", dirty);
}

function toast(message) {
  clearTimeout(toastTimer);
  ui.toast.textContent = message;
  ui.toast.classList.add("is-visible");
  toastTimer = setTimeout(() => ui.toast.classList.remove("is-visible"), TOAST_MS);
}

function field(label, control) {
  const wrapper = by("label", "kv-settings__field");

  wrapper.append(by("span", "", label), control);

  return wrapper;
}

function select(values, value, onChange) {
  const control = by("select");

  for (const item of values) {
    const option = by("option", "", item.label ?? item);
    option.value = item.value ?? item;
    option.selected = option.value === value;
    control.append(option);
  }

  control.addEventListener("change", () => onChange(control.value));

  return control;
}

function checkbox(value, onChange, disabled = false) {
  const control = by("input");
  control.type = "checkbox";
  control.checked = value;
  control.disabled = disabled;
  control.addEventListener("change", () => onChange(control.checked));

  return control;
}

function input(value, onChange, type = "text") {
  const control = by("input");
  control.type = type;
  control.value = value ?? "";
  control.addEventListener("input", () =>
    onChange(type === "number" ? Number(control.value) : control.value),
  );

  return control;
}

const RECIPE_OWN = "";

/**
 * A colour choice. "The recipe's own" clears the value, so the save removes
 * the key from config.toml and a later recipe change moves it again. Nothing
 * else depends on it, so the form is not rebuilt and focus stays put.
 */
function colourSelect(key, values) {
  const options = [{ value: RECIPE_OWN, label: "The recipe's own" }, ...values];

  return select(options, draft.setup[key] ?? RECIPE_OWN, (value) => {
    if (value === RECIPE_OWN) {
      setupTouched.delete(key);
      // Undefined, not deleted: the key keeps its place, so isDirty's JSON compare stays fair.
      draft.setup[key] = undefined;
    } else {
      setupTouched.add(key);
      draft.setup[key] = value;
    }
  });
}

function renderSetup() {
  ui.setup.replaceChildren();

  const recipe = select(
    snapshot.options.recipes.map((item) => ({ value: item.id, label: item.name })),
    draft.setup.recipe,
    (value) => {
      draft.setup.recipe = value;
      const chosen = snapshot.options.recipes.find((item) => item.id === value);

      if (chosen === undefined) return;

      if (!setupTouched.has("inputMode")) draft.setup.inputMode = chosen.inputMode;

      if (!setupTouched.has("colorscheme")) draft.setup.colorscheme = chosen.colorscheme;

      if (!setupTouched.has("appearance")) draft.setup.appearance = chosen.appearance;

      if (!setupTouched.has("omnibox")) {
        draft.setup.omnibox = chosen.omnibox;
        draft.layout.omnibox.region = chosen.omnibox;
      }

      if (!setupTouched.has("tabs")) {
        draft.setup.tabs = chosen.tabs;
        draft.layout.tabs.region = chosen.tabs;
      }

      renderSetup();
      renderLayout();
    },
  );

  const colorscheme = colourSelect("colorscheme", snapshot.options.colorschemes);

  const appearance = colourSelect("appearance", [
    { value: "system", label: "System" },
    { value: "dark", label: "Dark" },
    { value: "light", label: "Light" },
  ]);

  const inputMode = select(["vim", "standard"], draft.setup.inputMode, (value) => {
    setupTouched.add("inputMode");
    draft.setup.inputMode = value;
  });

  const omnibox = select(snapshot.options.omniboxRegions, draft.setup.omnibox, (value) => {
    setupTouched.add("omnibox");
    draft.setup.omnibox = value;
    draft.layout.omnibox.region = value;
    renderLayout();
  });

  const tabs = select(snapshot.options.tabsRegions, draft.setup.tabs, (value) => {
    setupTouched.add("tabs");
    draft.setup.tabs = value;
    draft.layout.tabs.region = value;
    renderLayout();
  });

  const density = select(
    ["compact", "normal", "comfortable"],
    draft.setup.density,
    (value) => (draft.setup.density = value),
  );

  const search = input(draft.setup.searchUrl, (value) => (draft.setup.searchUrl = value));

  for (const node of [recipe, colorscheme, appearance, inputMode, omnibox, tabs, density, search])
    node.addEventListener("change", queuePreview);
  search.addEventListener("input", queuePreview);

  ui.setup.append(
    field("Recipe", recipe),
    field("Colorscheme", colorscheme),
    field("Appearance", appearance),
    field("Keys", inputMode),
    field("URL bar", omnibox),
    field("Tabs", tabs),
    field("Density", density),
    field("Search URL", search),
  );
}

function renderLayout() {
  const table = by("table");
  const head = by("thead");
  const row = by("tr");

  for (const text of ["Element", "Region", "Order", "Size", "Visible", "Auto-hide"])
    row.append(by("th", "", text));
  head.append(row);
  table.append(head);

  const body = by("tbody");

  for (const option of snapshot.layoutOptions) {
    const placement = draft.layout[option.id];
    const tr = by("tr");

    const region = select(option.regions, placement.region, (value) => {
      placement.region = value;

      if (option.id === "omnibox") {
        setupTouched.add("omnibox");
        draft.setup.omnibox = value;
        renderSetup();
      } else if (option.id === "tabs") {
        setupTouched.add("tabs");
        draft.setup.tabs = value;
        renderSetup();
      }
    });

    region.setAttribute("aria-label", `${option.id} region`);

    const order = input(placement.order, (value) => (placement.order = value), "number");
    order.setAttribute("aria-label", `${option.id} order`);

    const size = input(placement.size ?? "", (value) => (placement.size = value || null));
    size.setAttribute("aria-label", `${option.id} size`);

    const visible = checkbox(placement.visible, (value) => (placement.visible = value));
    visible.setAttribute("aria-label", `${option.id} visible`);

    const autohide = checkbox(
      placement.autohide,
      (value) => (placement.autohide = value),
      !option.autohide,
    );

    autohide.setAttribute("aria-label", `${option.id} autohide`);

    for (const control of [region, order, size, visible, autohide])
      control.addEventListener("change", queuePreview);
    order.addEventListener("input", queuePreview);
    size.addEventListener("input", queuePreview);

    tr.append(
      by("th", "", option.id),
      by("td").appendChild(region).parentNode,
      by("td").appendChild(order).parentNode,
      by("td").appendChild(size).parentNode,
      by("td").appendChild(visible).parentNode,
      by("td").appendChild(autohide).parentNode,
    );
    body.append(tr);
  }

  table.append(body);
  ui.layout.replaceChildren(table);
}

function tokenEffective(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function renderTokens() {
  ui.tokens.replaceChildren();

  for (const token of draft.tokenOverrides) {
    const effective = by("code", "kv-settings__effective", tokenEffective(token.name));
    const control = input(token.override, (value) => (token.override = value));
    const row = field(token.name, control);
    row.className = "kv-settings__token";
    row.append(effective);
    row.dataset.group = token.group;
    row.dataset.name = token.name;
    control.addEventListener("input", queuePreview);
    ui.tokens.append(row);
  }

  filterTokens();
}

function filterTokens() {
  const query = ui.filter.value.toLowerCase();

  for (const row of ui.tokens.children)
    row.hidden = !row.dataset.name.toLowerCase().includes(query);
}

function renderKeys() {
  const table = by("table");
  const head = by("tr");

  for (const text of ["Action", "Description", "Keys", "Conflicts"])
    head.append(by("th", "", text));
  const thead = by("thead");
  thead.append(head);
  table.append(thead);

  const body = by("tbody");

  for (const action of snapshot.actions) {
    const row = by("tr");
    const keys = by("div", "kv-settings__keys");

    for (const binding of action.bindings) {
      const key = by("kbd", "", binding.notation);
      key.title = binding.table;
      keys.append(key);
    }

    const conflicts = by("div", "kv-settings__conflict");
    conflicts.textContent = action.conflicts.map((item) => item.reason).join("; ");
    row.append(by("td", "", action.command), by("td", "", action.description), by("td"), by("td"));
    row.children[2].append(keys);
    row.children[3].append(conflicts);
    body.append(row);
  }

  for (const conflict of snapshot.conflicts) {
    const row = by("tr");
    const detail = `${conflict.table}: ${conflict.notation}${conflict.file ? ` (${conflict.file})` : ""}`;
    row.append(
      by("td", "", "conflict"),
      by("td", "", detail),
      by("td", "", conflict.notation),
      by("td", "kv-settings__conflict", conflict.reason),
    );
    body.append(row);
  }

  table.append(body);
  ui.keys.replaceChildren(table);
}

function render(next) {
  snapshot = next;
  draft = structuredClone(snapshot.draft);
  savedDraft = structuredClone(snapshot.draft);
  setupTouched.clear();
  savedRevision = snapshot.revision;
  renderSetup();
  renderLayout();
  renderTokens();
  renderKeys();
  showDirty();
  setError();
}

function refreshEffectiveTokens() {
  for (const row of ui.tokens.children) {
    row.querySelector(".kv-settings__effective").textContent = tokenEffective(row.dataset.name);
  }
}

async function preview() {
  clearTimeout(previewTimer);
  const revision = Math.max(savedRevision, latestPreview) + 1;
  latestPreview = revision;

  try {
    const next = await request("/preview", { revision, draft });

    if (revision < latestPreview) return;
    snapshot = next;
    savedRevision = Math.max(savedRevision, revision);
    showDirty();
    renderKeys();
    refreshStyle(revision);
    setError();
  } catch (error) {
    setError(error);
    setState("Preview failed", true);
  }
}

function queuePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(preview, 80);
  ui.save.disabled = true;
}

function refreshStyle(revision) {
  const link = document.querySelector('link[rel="stylesheet"]');
  link.href = `style.css?preview=${revision}-${++styleRevision}`;
  link.addEventListener("load", refreshEffectiveTokens, { once: true });
}

function lockEditing(locked) {
  if (locked) {
    const controls = [
      ...document.querySelectorAll(".kv-settings input, .kv-settings select, .kv-settings button"),
    ];

    saveDisabled = controls.map((control) => [control, control.disabled]);

    for (const [control] of saveDisabled) control.disabled = true;

    return;
  }

  if (saveDisabled === null) return;

  for (const [control, disabled] of saveDisabled) control.disabled = disabled;
  saveDisabled = null;
}

async function save() {
  clearTimeout(previewTimer);
  setState("Saving…");
  lockEditing(true);

  try {
    const next = await request("/save", { revision: latestPreview, draft });
    saveDisabled = null;
    render(next);
    toast("Settings saved");
  } catch (error) {
    lockEditing(false);
    setError(error);
    setState("Save failed", true);
  }
}

async function revert() {
  try {
    const next = await request("/revert", { revision: latestPreview });
    render(next);
    refreshStyle(next.revision);
    toast("Changes reverted");
  } catch (error) {
    setError(error);
  }
}

ui.filter.addEventListener("input", filterTokens);

ui.save.addEventListener("click", save);

ui.revert.addEventListener("click", revert);

window.addEventListener("pagehide", () => {
  void fetch("/revert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ revision: latestPreview }),
    keepalive: true,
  });
});

try {
  render(await request("/state", {}));
} catch (error) {
  setError(error);
  setState("Could not load", true);
}
