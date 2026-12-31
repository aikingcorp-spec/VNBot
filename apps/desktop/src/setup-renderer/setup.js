(() => {
  const bridge = window.rakazoSetup;
  document.documentElement.dataset.platform = bridge?.platform ?? "browser";
  const lang = bridge?.locale?.lang ?? "en";
  const messages = bridge?.locale?.messages ?? {};

  /** Core's `translate`, which this plain page cannot import: English-keyed, `{name}` placeholders. */
  function t(message, values) {
    const template = Object.hasOwn(messages, message) ? messages[message] : message;
    if (!values) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  }

  /** The page is written in English; it switches to the app's language before it first paints. */
  function translatePage() {
    document.documentElement.lang = lang;
    document.documentElement.dir = bridge?.locale?.dir ?? "ltr";
    document.title = t(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text !== "") node.nodeValue = node.nodeValue.replace(text, () => t(text));
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(name);
        if (value !== null) element.setAttribute(name, t(value));
      }
    }
  }
  translatePage();

  const form = document.getElementById("setup");
  const choices = document.getElementById("instance-choices");
  const panelEmail = document.getElementById("panel-email");
  const setupEmail = document.getElementById("setup-email");
  const setupCode = document.getElementById("setup-code");
  const setupCodeLabel = document.getElementById("setup-code-label");
  const resendCode = document.getElementById("resend-code");
  const serverUrl = document.getElementById("server-url");
  const serverHeaders = document.getElementById("server-headers");
  const serverHeadersSection = document.getElementById("server-headers-section");
  const panelNew = document.getElementById("panel-new");
  const panelExisting = document.getElementById("panel-existing");
  const stackSection = document.getElementById("stack");
  const stackPhase = document.getElementById("stack-phase");
  const stackOutput = document.getElementById("stack-output");
  const stackDetail = document.getElementById("stack-detail");
  const stackDetails = document.getElementById("stack-details");
  const stackProgress = document.getElementById("stack-progress");
  const stackProgressFill = document.getElementById("stack-progress-fill");
  const stackHint = document.getElementById("stack-hint");
  const status = document.getElementById("status");
  const diagnosis = document.getElementById("diagnosis");
  const diagnosisChecks = document.getElementById("diagnosis-checks");
  const diagnosisSafety = document.getElementById("diagnosis-safety");
  const diagnosisPreview = document.getElementById("diagnosis-preview");
  const diagnosisPreviewLabel = document.getElementById("diagnosis-preview-label");
  const diagnosisCopy = document.getElementById("diagnosis-copy");
  const diagnosisResult = document.getElementById("diagnosis-result");
  const checkButton = document.getElementById("check");
  const continueButton = document.getElementById("continue");
  const quitButton = document.getElementById("quit");
  document.querySelector('label[for="mode-new"]').hidden = bridge?.thisComputer === false;

  const STACK_POLL_MS = 1000;
  /** How often setup looks for Docker again while it waits for the person to install or open it. */
  const DOCKER_RECHECK_MS = 3000;
  // Linux has Docker Engine and no single installer; macOS and Windows get Docker Desktop.
  const dockerDesktop = bridge?.platform !== "linux";
  const PHASE_LABELS = {
    "checking-docker": t("Getting ready…"),
    preparing: t("Getting ready…"),
    pulling: t("Downloading VNBot…"),
    starting: t("Starting VNBot…"),
    "waiting-healthy": t("Almost ready…"),
    ready: t("VNBot is ready."),
  };
  const TERMINAL_PHASES = new Set([
    "idle",
    "docker-missing",
    "docker-not-running",
    "ready",
    "failed",
  ]);
  const PHASE_PROGRESS = {
    "checking-docker": 0.06,
    preparing: 0.12,
    pulling: 0.2,
    starting: 0.82,
    "waiting-healthy": 0.92,
    ready: 1,
  };
  const PULL_SPAN = 0.6;
  /** Docker reports bytes pulled but never a total, so its pulls approach the next phase without reaching it. */
  const PULL_SCALE_BYTES = 1.2e9;

  let defaultLocalUrl = "";
  let firstRun = false;
  /** Setup was opened over a server window, so leaving it returns there instead of quitting. */
  let canGoBack = false;
  let cloudUrl = "";
  let cloudDestination = null;
  /** Bumped on user edits, mode switches, and new async runs; a run left behind is stale. */
  let requestGeneration = 0;
  /** Generation of the check in flight; an edit or mode switch retires it and releases its lock. */
  let activeCheck = 0;
  let showingCheckStatus = false;
  let stackPolling = false;
  let lastStack = null;
  let lastProgress = 0;
  let detailsOpen = false;
  /** Set when a failure opened the output; a retry closes it again, a person's own click does not. */
  let detailsOpenedByFailure = false;
  /** Resolves the poll wait early when the main process pushes a new state. */
  let wakePoll = null;
  /** `address` collects the mailbox, `code` collects the one-time code, `done` shows the computer. */
  let emailPhase = "done";
  let emailGate = false;
  let dockerRecheckTimer = null;
  /** True from a background look for Docker until it reports something other than its own check. */
  let dockerRechecking = false;

  function selectedMode() {
    const checked = form.querySelector('input[name="mode"]:checked');
    return checked === null ? "new" : checked.value;
  }

  function setStatus(message, tone, fromCheck = false) {
    showingCheckStatus = fromCheck;
    status.textContent = message;
    if (tone === undefined) status.removeAttribute("data-tone");
    else status.setAttribute("data-tone", tone);
    if (tone === "error" && !fromCheck) continueButton.textContent = t("Retry");
    if (tone === "error" && fromCheck) checkButton.textContent = t("Retry");
    else checkButton.textContent = t("Check connection");
    syncDiagnosis();
  }

  let diagnosisGeneration = 0;
  function resetDiagnosis() {
    diagnosisGeneration++;
    diagnosisResult.textContent = "";
    diagnosisChecks.textContent = "";
    diagnosisPreview.textContent = "";
    diagnosisPreview.hidden = diagnosisPreviewLabel.hidden = true;
    diagnosisCopy.disabled = true;
  }

  function syncDiagnosis() {
    diagnosis.hidden =
      !bridge?.diagnostics ||
      (status.dataset.tone !== "error" &&
        !(selectedMode() === "new" && lastStack?.phase === "failed"));
    if (diagnosis.hidden) {
      diagnosis.open = false;
      resetDiagnosis();
    }
  }

  const checkLabel = (check) => {
    if (check === "up") return lang === "vi" ? "hoạt động" : "available";
    if (check === "down") return lang === "vi" ? "gián đoạn" : "unavailable";
    if (check === "restarting") return lang === "vi" ? "đang khởi động lại" : "restarting";
    return lang === "vi" ? "chưa xác định" : "unknown";
  };
  document.getElementById("diagnosis-label").textContent =
    lang === "vi" ? "Tự kiểm tra" : "Self-diagnosis";
  diagnosisPreviewLabel.textContent =
    lang === "vi"
      ? "Nội dung sẽ sao chép. VNBot không tự gửi báo cáo."
      : "Text to copy. VNBot does not send this report.";
  const recoverySteps =
    lang === "vi"
      ? {
          "free-space": "Giải phóng dung lượng trên ổ đĩa rồi thử lại.",
          "check-permissions": "Kiểm tra quyền truy cập tệp của VNBot rồi thử lại.",
          "read-only": "Ổ đĩa chỉ cho phép đọc. Kiểm tra quyền ghi rồi thử lại.",
        }
      : {
          "free-space": "Free up disk space, then retry.",
          "check-permissions": "Check VNBot’s file access permissions, then retry.",
          "read-only": "This drive is read-only. Check write access, then retry.",
        };
  diagnosis.addEventListener("toggle", async () => {
    resetDiagnosis();
    if (!diagnosis.open || diagnosis.hidden) return;
    const generation = diagnosisGeneration;
    diagnosisChecks.textContent = lang === "vi" ? "Đang kiểm tra…" : "Checking…";
    try {
      const report = await bridge.diagnostics(false);
      if (generation !== diagnosisGeneration || !diagnosis.open) return;
      if (!report?.supportText) throw new Error("No support preview");
      const labels =
        lang === "vi"
          ? ["Dịch vụ trên máy", "Cơ sở dữ liệu", "Tác vụ nền", "Mạng"]
          : ["Local service", "Database", "Background worker", "Network"];
      const checks = [report.api, report.database, report.worker, report.remote];
      diagnosisChecks.textContent = [
        recoverySteps[report.startupRecovery],
        labels.map((label, index) => `${label}: ${checkLabel(checks[index])}`).join(" · "),
        lang === "vi"
          ? "Mục Mạng không kiểm tra đăng nhập hay kết nối AI."
          : "The network check does not test sign-in or AI access.",
      ]
        .filter(Boolean)
        .join("\n");
      diagnosisPreview.textContent = report.supportText;
      diagnosisPreview.hidden = diagnosisPreviewLabel.hidden = false;
      diagnosisCopy.disabled = false;
      diagnosis.scrollIntoView?.({ block: "nearest" });
    } catch {
      if (generation === diagnosisGeneration && diagnosis.open)
        diagnosisChecks.textContent =
          lang === "vi" ? "Chưa kiểm tra được VNBot." : "Could not check VNBot.";
    }
  });

  const diagnosisCopyFailed =
    lang === "vi" ? "Chưa sao chép được thông tin hỗ trợ." : "Could not copy support info.";
  diagnosisSafety.textContent =
    lang === "vi" ? "Dữ liệu bot hiện có vẫn được giữ." : "Your existing bot data is kept.";
  diagnosisCopy.textContent = lang === "vi" ? "Sao chép thông tin hỗ trợ" : "Copy support info";
  diagnosisCopy.addEventListener("click", async () => {
    const generation = diagnosisGeneration;
    diagnosisCopy.disabled = true;
    try {
      const report = await bridge.diagnostics(true);
      if (generation !== diagnosisGeneration) return;
      diagnosisResult.textContent = report
        ? lang === "vi"
          ? "Đã sao chép thông tin hỗ trợ."
          : "Support info copied."
        : diagnosisCopyFailed;
    } catch {
      if (generation === diagnosisGeneration) diagnosisResult.textContent = diagnosisCopyFailed;
    } finally {
      if (generation === diagnosisGeneration) diagnosisCopy.disabled = false;
    }
  });

  function setBusy(busy) {
    checkButton.disabled = busy;
    continueButton.disabled = busy;
  }

  /** A save in flight cannot be cancelled, so the choice it commits must not change under it. */
  function lockChoice(locked) {
    for (const input of form.querySelectorAll('input[name="mode"]')) {
      input.disabled = locked;
    }
    serverUrl.disabled = locked;
    serverHeaders.disabled = locked;
    if (canGoBack) quitButton.disabled = locked;
  }

  function syncPanels() {
    const mode = selectedMode();
    panelNew.hidden = mode !== "new";
    panelExisting.hidden = mode !== "existing";
    checkButton.hidden = mode !== "existing";
    // Only This computer can be waiting on Docker, where setup looks again on its own.
    continueButton.hidden = false;
    if (mode !== "new") continueButton.textContent = t("Continue");
    setStatus("");
  }

  function isDockerPhase(phase) {
    return phase === "docker-missing" || phase === "docker-not-running";
  }

  /** Downloads with a known size are measured against it; the rest count only while none has one. */
  function downloadProgress(stack) {
    const totals = stack.layerTotals ?? {};
    let done = 0;
    let unsized = 0;
    for (const [name, bytes] of Object.entries(stack.layerBytes ?? {})) {
      if (name in totals) done += bytes;
      else unsized += bytes;
    }
    const total = Object.values(totals).reduce((sum, size) => sum + size, 0);
    return { done, total, unsized };
  }

  const wholeSize = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const gigabytes = new Intl.NumberFormat(lang, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });

  function formatBytes(bytes) {
    if (bytes >= 1e9) return `${gigabytes.format(bytes / 1e9)} GB`;
    if (bytes >= 1e6) return `${wholeSize.format(bytes / 1e6)} MB`;
    if (bytes >= 1e3) return `${wholeSize.format(bytes / 1e3)} kB`;
    return `${wholeSize.format(bytes)} B`;
  }

  function progressFor(stack) {
    const base = PHASE_PROGRESS[stack.phase] ?? 0;
    if (stack.phase !== "pulling") return base;
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0) return base + PULL_SPAN * Math.min(1, done / total);
    return base + PULL_SPAN * (1 - Math.exp(-unsized / PULL_SCALE_BYTES));
  }

  function renderProgress(stack) {
    const running = stack.phase in PHASE_PROGRESS;
    stackProgress.hidden = !running;
    if (!running) {
      lastProgress = 0;
      stackProgressFill.style.width = "0%";
      return;
    }
    // A retry restarts at its phase, and a download whose size arrives late grows the total, so
    // measured bytes are shown as they are; otherwise the bar only ever moves forward.
    const exact =
      stack.phase === "checking-docker" ||
      (stack.phase === "pulling" && downloadProgress(stack).total > 0);
    lastProgress = exact ? progressFor(stack) : Math.max(lastProgress, progressFor(stack));
    const percent = (lastProgress * 100).toFixed(1);
    stackProgressFill.style.width = `${percent}%`;
    stackProgress.setAttribute("aria-valuenow", percent);
  }

  function downloadDetail(stack) {
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0)
      return t("{done} of {total}", { done: formatBytes(done), total: formatBytes(total) });
    return unsized > 0 ? t("{size} downloaded", { size: formatBytes(unsized) }) : "";
  }

  function renderDetails(stack) {
    stackDetail.textContent = stack.phase === "pulling" ? downloadDetail(stack) : "";

    // A new attempt clears the output, so drop an expansion the person did not ask for.
    if (stack.phase === "checking-docker" && detailsOpenedByFailure) {
      detailsOpen = false;
      detailsOpenedByFailure = false;
    }
    const hasOutput = stack.output.length > 0;
    // A failure asks the person to read the output, so open it for them.
    if (stack.phase === "failed" && hasOutput && !detailsOpen) {
      detailsOpen = true;
      detailsOpenedByFailure = true;
    }
    stackDetails.hidden = !hasOutput;
    stackDetails.setAttribute("aria-expanded", String(detailsOpen && hasOutput));
    stackOutput.hidden = !(detailsOpen && hasOutput);
    if (!stackOutput.hidden) {
      stackOutput.textContent = stack.output.join("\n");
      stackOutput.scrollTop = stackOutput.scrollHeight;
    }
  }

  function renderStack(stack) {
    const { phase } = stack;
    // A background re-check for Docker would flash "Getting ready…"; keep the waiting view until it
    // either finds Docker (and moves on) or settles back on a Docker phase.
    if (phase === "checking-docker" && dockerRechecking) return;
    dockerRechecking = false;
    lastStack = stack;
    syncDiagnosis();
    stackSection.hidden = phase === "idle";
    continueButton.hidden = phase === "docker-not-running";
    if (phase === "idle") {
      continueButton.textContent = t("Continue");
      return;
    }
    const waitingForDocker = isDockerPhase(phase);
    stackPhase.textContent =
      (waitingForDocker || phase === "failed" || (phase === "preparing" && stack.message)
        ? stack.message
        : PHASE_LABELS[phase]) ?? "";
    // Waiting for Docker is a step the person takes, not an error.
    if (phase === "failed") stackPhase.setAttribute("data-tone", "error");
    else if (phase === "ready") stackPhase.setAttribute("data-tone", "ok");
    else stackPhase.removeAttribute("data-tone");

    renderProgress(stack);
    renderDetails(stack);
    renderDockerHelp(phase);

    if (phase === "docker-missing")
      continueButton.textContent = dockerDesktop
        ? t("Download Docker Desktop")
        : t("Install Docker");
    else if (phase === "failed") continueButton.textContent = t("Retry");
    else continueButton.textContent = t("Continue");
    setBusy(!TERMINAL_PHASES.has(phase));
    if (waitingForDocker) scheduleDockerRecheck();
  }

  function renderDockerHelp(phase) {
    stackHint.hidden = phase !== "docker-missing";
    stackHint.textContent = dockerDesktop
      ? t(
          "Docker Desktop is a free app that runs VNBot in the background. Install it and open it once.",
        )
      : t("Install Docker Engine and start it.");
  }

  /** Looks for Docker again on a timer, so installing or opening it is all the person has to do. */
  function scheduleDockerRecheck() {
    if (dockerRecheckTimer !== null) return;
    dockerRecheckTimer = setTimeout(() => {
      dockerRecheckTimer = null;
      if (selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
      dockerRechecking = true;
      // Rendering the settled phase schedules the next look while Docker is still unavailable;
      // a look whose start or state read failed schedules its own, so polling never just stops.
      bridge.stack
        .start()
        .then(() => followStack())
        .catch(() => undefined)
        .finally(() => {
          if (stackPolling || selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
          dockerRechecking = false;
          scheduleDockerRecheck();
        });
    }, DOCKER_RECHECK_MS);
  }

  /** One "Name: value" per line; null when a line has no name. The main process validates the rest. */
  function readHeaders() {
    const headers = {};
    for (const line of serverHeaders.value.split("\n")) {
      if (line.trim() === "") continue;
      const colon = line.indexOf(":");
      if (colon <= 0) return null;
      headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }
    return headers;
  }

  async function save(mode, url, headers) {
    const generation = ++requestGeneration;
    // Locking the address blurs it; a failed save hands focus back so Enter can retry.
    const focused = document.activeElement;
    setBusy(true);
    lockChoice(true);
    setStatus(t("Connecting…"));
    try {
      const saved = await bridge.save({ mode, serverUrl: url, ...(headers ? { headers } : {}) });
      if (!saved.ok) {
        setStatus(saved.error ?? t("Could not save that address."), "error");
        if (emailGate) {
          setupCode.value = "";
          showEmailCode();
        }
      }
    } catch {
      setStatus(t("Could not save that address. Try again."), "error");
    } finally {
      lockChoice(false);
      if (focused instanceof HTMLElement && document.activeElement === document.body)
        focused.focus();
      // A newer run may own the controls by now; only their owner unlocks them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  /** Wakes on the next pushed state, and on the timer if a push is ever missed. */
  function waitForStackChange() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (wakePoll === finish) wakePoll = null;
        resolve();
      };
      wakePoll = finish;
      setTimeout(finish, STACK_POLL_MS);
    });
  }

  /**
   * Follows a start already in flight until it settles. Leaving "This computer"
   * ends the follow so the stack becoming ready never saves over that choice.
   */
  async function followStack() {
    if (stackPolling) return;
    stackPolling = true;
    try {
      while (true) {
        const stack = await bridge.stack.state();
        if (stack === null) throw new Error("Setup is not active");
        // Checked after the await: a mode change during it hands the form to the change
        // handler, and a save it started must stay busy and must not be re-rendered over.
        if (selectedMode() !== "new") return;
        renderStack(stack);
        if (TERMINAL_PHASES.has(stack.phase)) {
          if (stack.phase === "ready" && selectedMode() === "new" && emailPhase === "done") {
            const current = await bridge.state();
            if (selectedMode() !== "new") return;
            defaultLocalUrl = current.defaultLocalUrl;
            await save("new", defaultLocalUrl);
          }
          return;
        }
        await waitForStackChange();
      }
    } catch {
      // Only report a follow the person still sees; leaving "new" already handed the form back.
      if (selectedMode() === "new") {
        setStatus(t("Could not follow the local stack. Try again."), "error");
        setBusy(false);
      }
    } finally {
      stackPolling = false;
    }
  }

  async function runStack() {
    const generation = ++requestGeneration;
    setStatus("");
    setBusy(true);
    try {
      // A queued start still reads `idle`; leave the panel as it is and let the follow render it.
      const started = await bridge.stack.start();
      // The person left "This computer" mid-start; the next pushed state re-attaches the follow.
      if (generation !== requestGeneration) return;
      if (started !== null && started.phase !== "idle") renderStack(started);
    } catch {
      if (generation === requestGeneration) {
        setStatus(t("Could not start the local stack. Try again."), "error");
        setBusy(false);
      }
      return;
    }
    await followStack();
  }

  function setCheckStatus(message, tone) {
    setStatus(message, tone, true);
  }

  async function check() {
    const value = serverUrl.value;
    if (value.trim() === "") {
      setCheckStatus(t("Enter a server address first."), "error");
      return null;
    }
    const headers = readHeaders();
    if (headers === null) {
      setCheckStatus(t("Invalid custom headers"), "error");
      return null;
    }

    const generation = ++requestGeneration;
    activeCheck = generation;
    setBusy(true);
    setCheckStatus(t("Checking…"));
    try {
      const result = await bridge.test(value, headers);
      // The address or the mode changed under the test, so its result speaks for neither.
      if (generation !== requestGeneration) return result;
      if (result.ok) {
        serverUrl.value = result.url;
        setCheckStatus(t("VNBot answered at {url}.", { url: result.url }), "ok");
      } else {
        setCheckStatus(result.error ?? t("Could not reach that address."), "error");
      }
      return result;
    } catch {
      if (generation === requestGeneration) {
        setCheckStatus(t("Could not run the connection check. Try again."), "error");
      }
      return null;
    } finally {
      if (activeCheck === generation) activeCheck = 0;
      // Only the run that still owns the controls may unlock them.
      if (generation === requestGeneration) setBusy(false);
    }
  }

  form.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.name === "mode") {
      requestGeneration++;
      // The interrupted check completes stale and stays silent, so retire its lock here.
      const interruptedCheck = activeCheck !== 0;
      activeCheck = 0;
      syncPanels();
      // Unlock immediately when nothing on this mode owns the controls; followStack exits on its
      // next poll.
      if (selectedMode() !== "new" || interruptedCheck) setBusy(false);
      // Coming back to a stack still waiting for Docker resumes the look for it. Any other stack
      // waits for Continue, which follows it again and saves it once it is ready.
      if (selectedMode() === "new" && lastStack !== null && isDockerPhase(lastStack.phase)) {
        renderStack(lastStack);
      }
    }
  });

  function retireCheck() {
    // A check result (including a completed result) describes the previous inputs.
    if (showingCheckStatus) setStatus("");
    // Retire a pending check without unlocking controls held by a different operation.
    if (activeCheck === 0) return;
    requestGeneration++;
    activeCheck = 0;
    setBusy(false);
  }
  serverUrl.addEventListener("input", retireCheck);
  serverHeaders.addEventListener("input", retireCheck);

  checkButton.addEventListener("click", () => {
    void check();
  });

  stackDetails.addEventListener("click", () => {
    detailsOpen = !detailsOpen;
    detailsOpenedByFailure = false;
    if (lastStack !== null) renderDetails(lastStack);
  });

  quitButton.addEventListener("click", () => {
    if (bridge === undefined) {
      window.close();
      return;
    }
    void (canGoBack ? bridge.back() : bridge.quit());
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && canGoBack && !event.isComposing) quitButton.click();
  });

  function showEmailCode() {
    emailPhase = "code";
    panelEmail.hidden = false;
    choices.hidden = true;
    checkButton.hidden = true;
    setupCodeLabel.hidden = false;
    setupCode.hidden = false;
    resendCode.hidden = false;
  }

  async function continueEmail() {
    if (bridge.email === undefined) {
      setStatus(t("Setup could not start. Quit VNBot and try again."), "error");
      return;
    }
    setBusy(true);
    try {
      if (emailPhase === "address") {
        const result = await bridge.email.send(setupEmail.value.trim());
        if (!result.ok) {
          setStatus(result.error ?? t("Could not reach that address."), "error");
          return;
        }
        showEmailCode();
        setStatus(t("Check your email for a code."), "ok");
        setupCode.focus();
        return;
      }
      const result = await bridge.email.stage(setupEmail.value.trim(), setupCode.value.trim());
      if (!result.ok) {
        setStatus(result.error ?? t("That code was not accepted."), "error");
        return;
      }
      emailPhase = "done";
      panelEmail.hidden = true;
      choices.hidden = firstRun;
      syncPanels();
      setStatus("");
      if (cloudDestination) await save("existing", cloudDestination);
      else if (firstRun) await runStack();
      else continueButton.focus();
    } catch {
      setStatus(t("Could not reach that address."), "error");
    } finally {
      setBusy(false);
    }
  }

  resendCode.addEventListener("click", () => {
    emailPhase = "address";
    setupCode.value = "";
    void continueEmail();
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (emailPhase !== "done") {
      void continueEmail();
      return;
    }
    const mode = selectedMode();
    // Without Docker the main button is the download; setup keeps looking for Docker meanwhile.
    if (mode === "new" && lastStack?.phase === "docker-missing") {
      void bridge.openLink("docker-download");
    } else if (mode === "new") {
      if (lastStack !== null && lastStack.phase === "ready") void save("new", defaultLocalUrl);
      else void runStack();
    } else if (mode === "cloud") {
      void save("existing", cloudUrl);
    } else {
      const headers = readHeaders();
      if (headers === null) setStatus(t("Invalid custom headers"), "error");
      else void save("existing", serverUrl.value, headers);
    }
  });

  /** Pushed state keeps progress moving even when the OS throttles this window's timers. */
  function watchStack() {
    bridge.stack.onChange(() => {
      wakePoll?.();
      // A follow that ended on an error restarts here instead of leaving the panel frozen;
      // hold the controls until it has rendered the state it is restarting on.
      if (!stackPolling && selectedMode() === "new") {
        // A background look for Docker keeps the download button usable.
        if (!dockerRechecking) setBusy(true);
        void followStack();
      }
    });
  }

  async function init() {
    if (bridge === undefined) {
      setStatus(t("Setup bridge unavailable."), "error");
      setBusy(true);
      return;
    }

    watchStack();
    // Continue needs the Cloud address and any saved choice before it can submit.
    setBusy(true);
    try {
      const state = await bridge.state();
      if (state === null) throw new Error("Setup is not active");
      defaultLocalUrl = state.defaultLocalUrl;
      cloudUrl = state.cloudUrl;
      cloudDestination =
        state.selectCloud && state.saved?.mode === "existing" ? state.saved.serverUrl : null;
      firstRun = state.firstRun === true;
      canGoBack = state.canGoBack === true;
      if (canGoBack) {
        quitButton.textContent = t("Back");
        quitButton.removeAttribute("title");
      }
      if (firstRun) {
        choices.hidden = true;
        document.querySelector(".heading").textContent = t("Welcome to VNBot");
        document.querySelector(".subheading").hidden = true;
      }
      emailGate = state.emailGate === true;
      if (emailGate) emailPhase = "address";
      if (state.saved !== null) {
        const mode = state.saved.serverUrl === cloudUrl ? "cloud" : state.saved.mode;
        const modeInput = document.querySelector(`input[name="mode"][value="${mode}"]`);
        if (modeInput !== null) modeInput.checked = true;
        if (mode === "existing") serverUrl.value = state.saved.serverUrl;
        if (mode === "existing" && state.saved.headers) {
          serverHeaders.value = Object.entries(state.saved.headers)
            .map(([name, value]) => `${name}: ${value}`)
            .join("\n");
          serverHeadersSection.open = true;
        }
      }
      // Only resume a local start for local setup or onboarding. A running stack
      // can belong to another server window.
      const stack = state.saved?.mode === "existing" ? null : await bridge.stack.state();
      const attached = !state.selectCloud && stack !== null && stack.phase !== "idle";
      if (attached) document.getElementById("mode-new").checked = true;
      syncPanels();
      if (emailGate && emailPhase !== "done") {
        panelEmail.hidden = false;
        choices.hidden = true;
        checkButton.hidden = true;
      }
      setBusy(false);
      if (state.error) setStatus(state.error, "error");
      if (attached) {
        renderStack(stack);
        if (!TERMINAL_PHASES.has(stack.phase) || (firstRun && emailPhase === "done"))
          void followStack();
      }
      if (emailGate && emailPhase !== "done") setupEmail.focus();
      else if (cloudDestination) await save("existing", cloudDestination);
      else if (!attached && selectedMode() === "existing") serverUrl.focus();
      else if (!attached && firstRun) void runStack();
      else if (!attached) continueButton.focus();
    } catch {
      setStatus(t("Setup could not start. Quit VNBot and try again."), "error");
      setBusy(true);
    }
  }

  void init();
})();
