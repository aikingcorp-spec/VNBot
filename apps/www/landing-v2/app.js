(() => {
  const root = document.documentElement;
  const store = {
    get(key) {
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {}
    },
  };

  // Theme: follow the system until the visitor picks one, then remember it.
  const demoFrame = document.querySelector("[data-demo-frame]");
  const postDemo = (msg) => {
    try {
      demoFrame?.contentWindow?.postMessage(msg, window.location.origin);
    } catch {}
  };
  const currentTheme = () =>
    root.dataset.theme === "light" || root.dataset.theme === "dark"
      ? root.dataset.theme
      : window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";

  const saved = store.get("vnbot-theme");
  if (saved === "light" || saved === "dark") root.dataset.theme = saved;
  const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;
  for (const button of document.querySelectorAll("[data-theme-toggle]")) {
    button.addEventListener("click", () => {
      const dark = root.dataset.theme ? root.dataset.theme === "dark" : prefersDark();
      root.dataset.theme = dark ? "light" : "dark";
      store.set("vnbot-theme", root.dataset.theme);
      postDemo({ type: "vnbot-demo-theme", theme: root.dataset.theme });
    });
  }

  // Reveal sections as they enter.
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const revealables = document.querySelectorAll(".rv");
  if (reduced || !("IntersectionObserver" in window)) {
    for (const el of revealables) el.classList.add("in");
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("in");
            observer.unobserve(entry.target);
          }
        }
      },
      { rootMargin: "0px 0px -6% 0px" },
    );
    for (const el of revealables) observer.observe(el);
    // Anything still hidden near the end of the page (fast scroll, anchor jump) shows at once.
    const revealAll = () => {
      for (const el of revealables) el.classList.add("in");
    };
    window.addEventListener("hashchange", revealAll);
    window.addEventListener("beforeprint", revealAll);
    window.addEventListener(
      "scroll",
      () => {
        if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 200) revealAll();
      },
      { passive: true },
    );
  }

  // Demo iframe bridge: sync theme, tab switches, and hover pause.
  if (!demoFrame) return;
  const tabs = [...document.querySelectorAll("[data-tab]")];
  const shell = demoFrame.closest(".demo-shell");
  const setActiveTab = (index) => {
    for (const [i, tab] of tabs.entries()) tab.setAttribute("aria-selected", String(i === index));
  };

  demoFrame.addEventListener("load", () => {
    postDemo({ type: "vnbot-demo-theme", theme: currentTheme() });
  });
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => {
      setActiveTab(i);
      postDemo({ type: "vnbot-demo-scene", index: i });
    });
  });
  window.addEventListener("message", (event) => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type === "vnbot-demo-active" && typeof event.data.index === "number") {
      setActiveTab(event.data.index);
    }
  });
  shell?.addEventListener("mouseenter", () => postDemo({ type: "vnbot-demo-pause", paused: true }));
  shell?.addEventListener("mouseleave", () =>
    postDemo({ type: "vnbot-demo-pause", paused: false }),
  );
})();

// A static build can stay live across a VAT change.
for (const price of document.querySelectorAll("[data-vat-from]")) {
  const from = Number(price.dataset.vatFrom);
  const until = Number(price.dataset.vatUntil);
  function update() {
    const now = Date.now();
    price.hidden = now < from || now >= until;
    const next = now < from ? from : until;
    if (now < next && Number.isFinite(next)) setTimeout(update, Math.min(next - now, 2147483647));
  }
  update();
}

// Founding offer: the clock, and list prices once it ends.
function showPrices() {
  const yearly =
    document.querySelector('[data-billing="year"]')?.getAttribute("aria-pressed") === "true";
  for (const plans of document.querySelectorAll("[data-pricing]")) {
    const founding = Date.parse(plans.dataset.pricingFounding) > Date.now();
    const state = yearly ? "year" : founding ? "founding" : "month";
    for (const el of plans.querySelectorAll("[data-when]")) el.hidden = el.dataset.when !== state;
  }
}
for (const offer of document.querySelectorAll("[data-founding]")) {
  const deadline = Date.parse(offer.dataset.founding);
  const digits = [...offer.querySelectorAll("[data-clock]")];
  function tick() {
    const seconds = Math.ceil((deadline - Date.now()) / 1000);
    offer.hidden = !(seconds > 0);
    if (offer.hidden) return showPrices();
    [
      Math.floor(seconds / 86400),
      Math.floor(seconds / 3600) % 24,
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ].forEach((n, i) => {
      if (digits[i]) digits[i].textContent = String(n).padStart(2, "0");
    });
    setTimeout(tick, 1000);
  }
  tick();
}

// Pricing: monthly / yearly switch.
for (const button of document.querySelectorAll("[data-billing]")) {
  button.addEventListener("click", () => {
    const yearly = button.dataset.billing === "year";
    for (const b of document.querySelectorAll("[data-billing]"))
      b.setAttribute("aria-pressed", String(b === button));
    for (const link of document.querySelectorAll("[data-plan-cta]")) {
      const url = new URL(link.href);
      url.searchParams.set("interval", yearly ? "year" : "month");
      link.href = url.href;
    }
    for (const el of document.querySelectorAll("[data-price-month]")) el.hidden = yearly;
    for (const el of document.querySelectorAll("[data-price-year]")) el.hidden = !yearly;
    showPrices();
  });
}

for (const catalog of document.querySelectorAll("[data-catalog]")) {
  const links = [...catalog.querySelectorAll(".cabinet-index a")];
  const panels = [...catalog.querySelectorAll(".specimen")];
  const filters = [...catalog.querySelectorAll("[data-filter]")];
  if (!links.length) continue;

  function select(link) {
    for (const item of links) {
      if (item === link) item.setAttribute("aria-current", "true");
      else item.removeAttribute("aria-current");
    }
    for (const panel of panels) panel.hidden = link.hash !== "#" + panel.id;
  }
  function filter(value) {
    for (const link of links) link.hidden = Boolean(value) && link.dataset.category !== value;
    for (const button of filters)
      button.setAttribute("aria-pressed", String(button.dataset.filter === value));
  }
  function followHash() {
    const link = links.find((item) => item.hash === location.hash);
    if (link?.hidden) filter("");
    select(link ?? links.find((item) => !item.hidden));
  }
  for (const link of links) {
    link.addEventListener("click", (event) => {
      if (event.ctrlKey || event.shiftKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      select(link);
      history.replaceState(null, "", link.hash);
    });
  }
  for (const button of filters) {
    button.addEventListener("click", () => {
      filter(button.dataset.filter);
      const next =
        links.find((link) => !link.hidden && link.hasAttribute("aria-current")) ??
        links.find((link) => !link.hidden);
      select(next);
      history.replaceState(null, "", next.hash);
    });
  }
  if (filters.length) filters[0].parentElement.hidden = false;
  followHash();
  window.addEventListener("hashchange", followHash);
}

for (const button of document.querySelectorAll("[data-copy]")) {
  button.addEventListener("click", async () => {
    const code = button.parentElement.querySelector("code");
    const status = button.nextElementSibling;
    const vi = document.documentElement.lang === "vi";
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = vi ? "Đã sao chép" : "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status.textContent = vi
        ? "Đã chọn lệnh để bạn sao chép."
        : "Command selected for manual copying.";
    }
  });
}

const foldText = (text) =>
  text.toLocaleLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");
for (const market of document.querySelectorAll("[data-market]")) {
  const tools = market.querySelector(".market-tools");
  const search = tools.querySelector("input");
  const collection = tools.querySelector("select");
  const buttons = [...tools.querySelectorAll("[data-profession]")];
  const groups = [...market.querySelectorAll("[data-market-group]")];
  let profession = "";
  function filter() {
    const query = foldText(search.value.trim());
    for (const group of groups) {
      const rows = [...group.querySelectorAll("[data-market-item]")];
      for (const row of rows)
        row.hidden =
          !foldText(row.textContent).includes(query) ||
          Boolean(collection?.value && !row.dataset.sets.split(" ").includes(collection.value));
      group.hidden =
        Boolean(profession && group.dataset.marketGroup !== profession) ||
        rows.every((row) => row.hidden);
    }
    market.querySelector("[data-featured]").hidden = Boolean(
      query || profession || collection?.value,
    );
    market.querySelector("[data-empty]").hidden = groups.some((group) => !group.hidden);
  }
  for (const button of buttons)
    button.addEventListener("click", () => {
      profession = button.dataset.profession;
      for (const item of buttons) item.setAttribute("aria-pressed", String(item === button));
      filter();
    });
  tools.hidden = false;
  tools.addEventListener("input", filter);
}

function activateBotSheet(sheet) {
  const list = sheet.querySelector("[data-sheet-tabs]");
  const buttons = [...list.querySelectorAll("button")];
  const panels = [...sheet.querySelectorAll("[data-bot-panel]")];
  const mobile = matchMedia("(max-width:700px)");
  const orientation = () =>
    list.setAttribute("aria-orientation", mobile.matches ? "horizontal" : "vertical");
  function select(index, focus = false) {
    buttons.forEach((button, i) => {
      button.setAttribute("aria-selected", String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    sheet.querySelector(".sheet-scroll").scrollTop = 0;
    if (focus) buttons[index].focus({ preventScroll: true });
    if (mobile.matches) list.scrollLeft = buttons[index].offsetLeft - list.offsetLeft - 12;
  }
  list.setAttribute("role", "tablist");
  orientation();
  list.addEventListener("focusin", orientation);
  buttons.forEach((button, i) => {
    button.setAttribute("role", "tab");
    const panel = panels[i];
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    panel.tabIndex = 0;
    button.addEventListener("click", () => select(i));
    button.addEventListener("keydown", (event) => {
      const keys = mobile.matches ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
      const next =
        event.key === keys[0]
          ? i - 1
          : event.key === keys[1]
            ? i + 1
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : null;
      if (next === null) return;
      event.preventDefault();
      select((next + buttons.length) % buttons.length, true);
    });
  });
  list.hidden = false;
  select(0);
}
for (const sheet of document.querySelectorAll("[data-bot-sheet]")) activateBotSheet(sheet);

const dialog = document.querySelector(".bot-dialog");
if (dialog && typeof dialog.showModal === "function") {
  let load;
  const close = () => {
    load?.abort();
    if (history.state?.botPath) history.back();
    else dialog.close();
  };
  async function show(url, fromHistory) {
    load?.abort();
    const req = new AbortController();
    load = req;
    try {
      const response = await fetch(url, { signal: req.signal });
      if (!response.ok) throw Error("Detail unavailable");
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      const sheet = doc.querySelector("[data-bot-sheet]");
      if (!sheet) throw Error("Missing bot detail");
      dialog.replaceChildren(sheet);
      const button = sheet.querySelector("[data-close-bot]");
      button.hidden = false;
      button.addEventListener("click", close);
      if (!fromHistory) history.pushState({ botPath: new URL(url).pathname }, "", url);
      if (!dialog.open) dialog.showModal();
      button.focus({ preventScroll: true });
      activateBotSheet(sheet);
    } catch (error) {
      if (error.name !== "AbortError") location.assign(url);
    }
  }
  for (const link of document.querySelectorAll("[data-bot-link]"))
    link.addEventListener("click", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.button !== 0) return;
      e.preventDefault();
      show(link.href, false);
    });
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) close();
  });
  window.addEventListener("popstate", (e) => {
    load?.abort();
    if (e.state?.botPath === location.pathname) show(location.href, true);
    else if (dialog.open) dialog.close();
  });
}

document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-share-bot]");
  if (!button) return;
  const url = new URL(location.pathname, location.origin).href;
  try {
    await navigator.clipboard.writeText(url);
    button.querySelector("span").textContent =
      document.documentElement.lang === "vi" ? "Đã sao chép" : "Copied";
  } catch {
    const field = document.createElement("input");
    field.readOnly = true;
    field.value = url;
    field.setAttribute("aria-label", button.textContent);
    button.replaceWith(field);
    field.select();
  }
});
for (const group of document.querySelectorAll("[data-guide-search]")) {
  const search = group.querySelector("input");
  const links = [...group.querySelectorAll("[data-guide-entry]")];
  group.querySelector("label").hidden = false;
  search.addEventListener("input", () => {
    const phrase = foldText(search.value.trim());
    for (const link of links) link.hidden = !foldText(link.dataset.guideEntry).includes(phrase);
    group.querySelector("[role=status]").hidden = links.some((link) => !link.hidden);
  });
}
for (const menu of document.querySelectorAll("[data-flyout]")) {
  document.addEventListener("click", (event) => {
    if (!menu.contains(event.target)) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
}
const guideNav = document.querySelector(".guide-nav-disclosure");
if (guideNav) {
  const narrow = window.matchMedia("(max-width:760px)");
  const update = () => {
    guideNav.open = !narrow.matches;
  };
  update();
  narrow.addEventListener("change", update);
}

// Visit counting, and the source a visitor came from. The app reads the same cookie at sign-up.
(() => {
  if (navigator.webdriver) return;
  const cookieName = "rakazo_signup_attribution";
  const label = /^[a-zA-Z0-9][a-zA-Z0-9 ._~-]{0,99}$/;
  const own = location.hostname;
  let origin = {};
  try {
    const saved = document.cookie.split("; ").find((c) => c.startsWith(`${cookieName}=`));
    if (saved) origin = JSON.parse(decodeURIComponent(saved.slice(cookieName.length + 1)));
    else {
      const params = new URLSearchParams(location.search);
      for (const [field, name] of [
        ["utmSource", "utm_source"],
        ["utmMedium", "utm_medium"],
        ["utmCampaign", "utm_campaign"],
        ["utmContent", "utm_content"],
        ["utmTerm", "utm_term"],
      ]) {
        const value = params.get(name)?.trim();
        if (value && label.test(value)) origin[field] = value;
      }
      const from = document.referrer ? new URL(document.referrer).hostname : "";
      if (/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(from) && from !== own && !from.endsWith(`.${own}`))
        origin.referringDomain = from;
      if (Object.keys(origin).length) {
        const value = encodeURIComponent(JSON.stringify(origin));
        // biome-ignore lint/suspicious/noDocumentCookie: the Cookie Store API is missing in several in-app browsers
        document.cookie = `${cookieName}=${value}; Path=/; Max-Age=2592000; SameSite=Lax; Secure; Domain=${own}`;
      }
    }
  } catch {}

  let first = false;
  try {
    const today = new Date().toISOString().slice(0, 10);
    first = localStorage.getItem("vnbot-visit-day") !== today;
    localStorage.setItem("vnbot-visit-day", today);
  } catch {}

  const send = (event, place) => {
    try {
      navigator.sendBeacon(
        "/measure",
        JSON.stringify({
          event,
          path: location.pathname,
          place,
          first: event === "view" && first,
          source: origin.utmSource || origin.referringDomain,
          campaign: origin.utmCampaign,
          device: matchMedia("(max-width:760px)").matches ? "phone" : "computer",
        }),
      );
    } catch {}
  };
  send("view");

  const placeOf = (link) => {
    if (link.closest("header")) return "header";
    if (link.closest(".hero")) return "hero";
    if (link.closest(".closing")) return "closing";
    if (link.closest("footer")) return "footer";
    return link.closest("[id^=plan-]")?.id || link.closest("section[id]")?.id || "page";
  };
  const onLink = (event) => {
    const link = event.target.closest?.("a[href]");
    if (!link || (event.type === "auxclick" && event.button !== 1)) return;
    const url = new URL(link.href);
    if (url.hostname === `cloud.${own}`) {
      const place = placeOf(link);
      if (!Object.keys(origin).length) {
        // Someone who came straight here still tells the app which button brought them.
        url.searchParams.set("utm_source", own);
        url.searchParams.set("utm_medium", "landing");
        url.searchParams.set("utm_content", place);
        link.href = url.href;
      }
      send(url.pathname === "/sign-in" ? "signin" : "start", place);
    } else if (url.hostname === `dl.${own}` && url.pathname.startsWith("/desktop/"))
      send("download", url.pathname.split(".").pop());
  };
  document.addEventListener("click", onLink);
  document.addEventListener("auxclick", onLink);
})();
