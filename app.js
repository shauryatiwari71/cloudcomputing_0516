(function () {
    "use strict";

    const opt = window.CloudWiseOptimizer;
    const API_BASE = "";

    let currentAnalysis = null;
    let activeSimMode = "reactive";
    let savedScenarios = [];
    let backendOnline = false;

    const $ = id => document.getElementById(id);

    function escapeHtml(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatINR(num, decimals = 0) {
        const value = Number(num) || 0;
        return "₹" + value.toLocaleString("en-IN", {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    }

    function showToast(message, type = "info", duration = 3400) {
        const container = $("toastContainer");
        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        toast.innerHTML = `<span>${escapeHtml(message)}</span>`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(8px)";
            toast.style.transition = "all 0.2s ease";
            setTimeout(() => toast.remove(), 220);
        }, duration);
    }

    async function copyText(text, successMsg = "Copied to clipboard!") {
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement("textarea");
                ta.value = text;
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                ta.remove();
            }
            showToast(successMsg, "success");
        } catch (_) {
            showToast("Copy failed — link: " + text, "warning", 5000);
        }
    }

    function initTheme() {
        const saved = localStorage.getItem("cloudwise_theme");
        const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
        const theme = saved || (prefersDark ? "dark" : "light");
        document.documentElement.setAttribute("data-theme", theme);
        $("themeToggleBtn").textContent = theme === "dark" ? "☀️" : "🌙";
    }

    function toggleTheme() {
        const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
        const next = current === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        localStorage.setItem("cloudwise_theme", next);
        $("themeToggleBtn").textContent = next === "dark" ? "☀️" : "🌙";
        if (currentAnalysis) {
            renderBreakEven(currentAnalysis.breakEven);
            renderSimulation(currentAnalysis);
        }
    }

    function getFormInput() {
        const trafficRaw = $("traffic").value
            .split(",")
            .map(v => Number(v.trim()));
        return {
            users: Number($("users").value),
            storage: Number($("storage").value),
            transfer: Number($("transfer").value),
            traffic: trafficRaw,
            os: $("os").checked,
            campus: $("campus").checked,
            target: Number($("targetSlider").value) / 100,
            strategy: $("strategySelect").value
        };
    }

    function applyTemplate(templateKey) {
        const tpl = opt.TEMPLATES[templateKey];
        if (!tpl) return;
        $("users").value = tpl.users;
        $("storage").value = tpl.storage;
        $("transfer").value = tpl.transfer;
        $("traffic").value = tpl.traffic.join(",");
        $("os").checked = tpl.os;
        $("campus").checked = tpl.campus;
        $("template").value = templateKey;

        document.querySelectorAll("#presetChips .preset-chip").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.template === templateKey);
        });

        runAnalysis({ quiet: true });
    }

    function runAnalysis({ quiet = false } = {}) {
        const input = getFormInput();
        const result = opt.analyze(input);

        if (result.error) {
            if (!quiet) showToast(result.error, "error");
            $("trafficStats").textContent = "Invalid input";
            return false;
        }

        currentAnalysis = result;
        activeSimMode = result.input.strategy;
        syncSimModeButtons();

        renderHeroKPIs(result);
        renderSparkline(result.input.traffic);
        renderRecommendation(result);
        renderCosts(result);
        renderBreakEven(result.breakEven);
        renderProviders(result.providers);
        renderSimulation(result);

        if (!quiet) showToast("Workload analysis updated!", "success", 2000);
        return true;
    }

    function syncSimModeButtons() {
        document.querySelectorAll("#simModeTabs button").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.mode === activeSimMode);
        });
    }

    function renderHeroKPIs(res) {
        const sim = res.simulations[activeSimMode];
        $("heroModel").textContent = `${res.recommendation.serviceModel} · ${res.recommendation.deploymentModel.replace(" Cloud", "")}`;
        $("heroCost").textContent = formatINR(res.recommendation.cheapestCost, 0) + "/mo";
        $("heroSaving").textContent = formatINR(sim.monthlySaving, 0);
        $("heroBreach").textContent = `${sim.breachHours} hrs`;
        $("trafficStats").textContent = `Peak: ${res.metrics.peakTraffic} · Avg: ${res.metrics.avgTraffic}`;
    }

    function renderSparkline(traffic) {
        const w = 310;
        const h = 54;
        const max = Math.max(...traffic, 1);
        const pad = 4;
        const step = (w - pad * 2) / (traffic.length - 1);

        const points = traffic.map((v, i) => {
            const x = pad + i * step;
            const y = h - pad - ((v / max) * (h - pad * 2));
            return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        const areaPoints = `${pad},${h - pad} ${points.join(" ")} ${w - pad},${h - pad}`;

        $("sparklineChart").innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" aria-label="24-hour traffic sparkline">
                <defs>
                    <linearGradient id="sparkFill" x1="0" x2="0" y1="0" y2="1">
                        <stop offset="0%" stop-color="#2563eb" stop-opacity="0.32" />
                        <stop offset="100%" stop-color="#2563eb" stop-opacity="0.02" />
                    </linearGradient>
                </defs>
                <polygon points="${areaPoints}" fill="url(#sparkFill)" />
                <polyline points="${points.join(" ")}" fill="none" stroke="#2563eb" stroke-width="2" stroke-linejoin="round" />
            </svg>
        `;
    }

    function renderRecommendation(res) {
        const rec = res.recommendation;
        const m = res.metrics;
        const spikinessClass = m.spikiness >= 2.2 ? "badge-warning" : "badge-success";
        $("spikinessBadge").className = `badge ${spikinessClass}`;
        $("spikinessBadge").textContent = `Spikiness: ${m.spikiness.toFixed(2)}× (${m.spikiness >= 2.2 ? "Bursty" : "Steady"})`;

        $("recommendation").innerHTML = `
            <div class="rec-grid">
                <div class="rec-box highlight">
                    <div class="rec-label">Service Model</div>
                    <div class="rec-value">${escapeHtml(rec.serviceModel)}</div>
                    <div class="rec-sub">${escapeHtml(rec.serviceReason)}</div>
                </div>
                <div class="rec-box">
                    <div class="rec-label">Deployment Model</div>
                    <div class="rec-value">${escapeHtml(rec.deploymentModel)}</div>
                    <div class="rec-sub">${escapeHtml(rec.deploymentNote)}</div>
                </div>
                <div class="rec-box">
                    <div class="rec-label">Suggested IaaS Instance</div>
                    <div class="rec-value">${escapeHtml(rec.instance.name)} (${rec.instance.vcpu} vCPU)</div>
                    <div class="rec-sub">
                        ${rec.instance.ramGb} GB RAM · ₹${rec.instance.price}/hr · Peak: <b>${m.peakInstances}</b> instance${m.peakInstances > 1 ? "s" : ""} at ${m.peakTraffic} rps
                    </div>
                </div>
            </div>
        `;

        $("insights").innerHTML = res.insights.map(item => `
            <div class="insight-item ${escapeHtml(item.level)}">
                <div class="insight-top">
                    <strong>${escapeHtml(item.title)}</strong>
                    <span class="badge badge-primary">${escapeHtml(item.tag)}</span>
                </div>
                <p>${escapeHtml(item.detail)}</p>
            </div>
        `).join("");

        const pred = res.simulations.predictive;
        $("ecoStrip").innerHTML = `
            <span style="font-size:1.35rem;">🌱</span>
            <div>
                <strong>Green Cloud Impact (Predictive Scaling):</strong>
                Saves an estimated <b>${pred.kwhSavedMonthly} kWh</b> and
                <b>${pred.co2SavedKgMonthly} kg CO₂/month</b> compared to keeping peak servers running 24/7.
            </div>
        `;
    }

    function renderCosts(res) {
        const { options, metrics, recommendation } = res;
        $("cheapestBadge").textContent = `Cheapest: ${recommendation.cheapestOption}`;

        $("costSummaryMetrics").innerHTML = `
            <div class="metric-card good">
                <small>Lowest Monthly Total</small>
                <strong>${formatINR(recommendation.cheapestCost, 0)}</strong>
                <span>${escapeHtml(recommendation.cheapestOption)}</span>
            </div>
            <div class="metric-card">
                <small>Max Savings vs Highest</small>
                <strong>${formatINR(recommendation.maxSavingsVsWorst, 0)}</strong>
                <span>per month optimized</span>
            </div>
            <div class="metric-card">
                <small>Storage Cost (₹2/GB)</small>
                <strong>${formatINR(metrics.storageCost, 0)}</strong>
                <span>${res.input.storage} GB provisioned</span>
            </div>
            <div class="metric-card">
                <small>Data Transfer (₹5/GB)</small>
                <strong>${formatINR(metrics.transferCost, 0)}</strong>
                <span>${res.input.transfer} GB egress/mo</span>
            </div>
        `;

        $("costBars").innerHTML = options.map((o, idx) => `
            <div class="cost-bar-row ${idx === 0 ? "cheapest" : idx === 1 ? "runner" : ""}">
                <div class="cost-bar-name">
                    <span>${escapeHtml(o.name)}</span>
                    ${idx === 0 ? `<span class="badge badge-success">Best</span>` : ""}
                </div>
                <div class="cost-bar-track">
                    <div class="cost-bar-fill" style="width:${Math.max(4, o.sharePct)}%"></div>
                </div>
                <div class="cost-bar-amount">${formatINR(o.total, 0)}</div>
            </div>
        `).join("");

        const rows = options.map((o, idx) => `
            <tr class="${idx === 0 ? "best-row" : ""}">
                <td>
                    <strong>${escapeHtml(o.name)}</strong>
                    <div style="font-size:0.73rem;color:var(--text-soft);">${escapeHtml(o.note)}</div>
                </td>
                <td class="num">${formatINR(o.compute, 2)}</td>
                <td class="num">${formatINR(o.storage, 2)}</td>
                <td class="num">${formatINR(o.transfer, 2)}</td>
                <td class="num"><strong>${formatINR(o.total, 2)}</strong></td>
                <td class="num">${idx === 0 ? `<span class="badge badge-success">Lowest</span>` : "+" + formatINR(o.deltaVsCheapest, 0)}</td>
            </tr>
        `).join("");

        $("costTable").innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Cloud Option</th>
                            <th class="num">Compute</th>
                            <th class="num">Storage</th>
                            <th class="num">Transfer</th>
                            <th class="num">Monthly Total</th>
                            <th class="num">vs. Cheapest</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    }

    function renderBreakEven(breakEven) {
        const months = breakEven.months;
        const w = 440;
        const h = 210;
        const padL = 56;
        const padR = 14;
        const padT = 14;
        const padB = 28;
        const plotW = w - padL - padR;
        const plotH = h - padT - padB;

        const maxVal = Math.max(
            ...months.map(m => Math.max(m.onPremise, m.iaasOnDemand, m.iaasAutoScaled)),
            1
        );

        const toX = m => padL + (m / 36) * plotW;
        const toY = v => padT + plotH - (v / maxVal) * plotH;

        const linePath = key => months.map((m, i) => `${i === 0 ? "M" : "L"}${toX(m.month).toFixed(1)},${toY(m[key]).toFixed(1)}`).join(" ");

        const gridLines = [0, 0.25, 0.5, 0.75, 1].map(f => {
            const y = padT + plotH * (1 - f);
            const val = maxVal * f;
            const label = val >= 100000 ? `₹${(val / 100000).toFixed(1)}L` : `₹${Math.round(val / 1000)}k`;
            return `
                <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.12" stroke-dasharray="3,3"/>
                <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="currentColor" fill-opacity="0.65" font-size="10">${label}</text>
            `;
        }).join("");

        const xTicks = [0, 6, 12, 18, 24, 30, 36].map(m => `
            <text x="${toX(m)}" y="${h - 8}" text-anchor="middle" fill="currentColor" fill-opacity="0.65" font-size="10">${m}m</text>
        `).join("");

        $("breakEvenChart").innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" style="color:var(--text-muted);" aria-label="36-month break-even chart">
                ${gridLines}
                ${xTicks}
                <path d="${linePath("onPremise")}" fill="none" stroke="#ef4444" stroke-width="2.2" />
                <path d="${linePath("iaasOnDemand")}" fill="none" stroke="#2563eb" stroke-width="2.2" />
                <path d="${linePath("iaasAutoScaled")}" fill="none" stroke="#10b981" stroke-width="2.4" />
            </svg>
        `;

        const od = breakEven.crossoverVsOnDemand;
        const auto = breakEven.crossoverVsAuto;
        const noteParts = [];
        noteParts.push(od ? `On-Premise breaks even vs. IaaS On-Demand at <b>month ${od}</b>.` : `IaaS On-Demand stays cheaper than On-Premise for all 36 months.`);
        noteParts.push(auto ? `vs. Auto-Scaled at <b>month ${auto}</b>.` : `IaaS Auto-Scaled remains cheaper across the full 3-year window.`);
        $("breakEvenNote").innerHTML = noteParts.join(" ");
    }

    function renderProviders(providers) {
        $("providerGrid").innerHTML = providers.map((p, idx) => `
            <div class="provider-card" style="border-top-color:${escapeHtml(p.color)};">
                <strong>${escapeHtml(p.name)}</strong>
                <div class="region">${escapeHtml(p.region)}${idx === 0 ? ` · <span style="color:var(--success);font-weight:700;">Lowest</span>` : ""}</div>
                <div class="price">${formatINR(p.estimatedMonthly, 0)}</div>
                <small>${escapeHtml(p.strength)}</small>
            </div>
        `).join("");
    }

    function renderSimulation(res) {
        const sim = res.simulations[activeSimMode];
        const breachClass = sim.breachHours === 0 ? "good" : sim.breachHours <= 3 ? "warn" : "bad";
        const effClass = sim.efficiencyScore >= 75 ? "good" : sim.efficiencyScore >= 50 ? "warn" : "bad";

        $("heroSaving").textContent = formatINR(sim.monthlySaving, 0);
        $("heroBreach").textContent = `${sim.breachHours} hrs`;

        $("simMetrics").innerHTML = `
            <div class="metric-card ${sim.monthlySaving > 0 ? "good" : ""}">
                <small>Monthly Saving vs Fixed Peak</small>
                <strong>${formatINR(sim.monthlySaving, 0)}</strong>
                <span>${sim.savingPct}% lower compute spend</span>
            </div>
            <div class="metric-card ${breachClass}">
                <small>SLA Breach Hours / Day</small>
                <strong>${sim.breachHours} / 24</strong>
                <span>${sim.breachHours === 0 ? "Zero downtime risk" : `Peak gap: ${sim.peakSlaGap} instance(s)`}</span>
            </div>
            <div class="metric-card">
                <small>Unused Capacity Waste</small>
                <strong>${sim.wastePct}%</strong>
                <span>Peak needs ${sim.peakInstances} instance(s)</span>
            </div>
            <div class="metric-card ${effClass}">
                <small>Efficiency Score</small>
                <strong>${sim.efficiencyScore} / 100</strong>
                <span>Balances cost & SLA safety</span>
            </div>
        `;

        const w = 780;
        const h = 250;
        const padL = 40;
        const padR = 44;
        const padT = 18;
        const padB = 30;
        const plotW = w - padL - padR;
        const plotH = h - padT - padB;
        const maxInst = Math.max(...sim.hours.map(x => Math.max(x.required, x.available)), 1);
        const maxTraffic = Math.max(...sim.hours.map(x => x.traffic), 1);
        const groupW = plotW / 24;
        const barW = Math.max(5, (groupW - 6) / 2);

        const yGrid = Array.from({ length: maxInst + 1 }, (_, i) => i).filter(i => {
            if (maxInst <= 6) return true;
            return i === 0 || i === maxInst || i % Math.ceil(maxInst / 5) === 0;
        }).map(val => {
            const y = padT + plotH - (val / maxInst) * plotH;
            return `
                <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="currentColor" stroke-opacity="0.1" />
                <text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="currentColor" fill-opacity="0.65" font-size="10">${val}</text>
            `;
        }).join("");

        const bars = sim.hours.map((hr, i) => {
            const x = padL + i * groupW + 3;
            const reqH = (hr.required / maxInst) * plotH;
            const availH = (hr.available / maxInst) * plotH;
            const availColor = hr.breach ? "#ef4444" : "#10b981";
            return `
                <g class="sim-bar-group" data-hour="${i}" style="cursor:pointer;">
                    <rect x="${padL + i * groupW}" y="${padT}" width="${groupW}" height="${plotH}" fill="transparent" />
                    <rect x="${x.toFixed(1)}" y="${(padT + plotH - reqH).toFixed(1)}" width="${barW.toFixed(1)}" height="${reqH.toFixed(1)}" rx="2" fill="#94a3b8" fill-opacity="0.85" />
                    <rect x="${(x + barW + 1).toFixed(1)}" y="${(padT + plotH - availH).toFixed(1)}" width="${barW.toFixed(1)}" height="${availH.toFixed(1)}" rx="2" fill="${availColor}" />
                    ${i % 2 === 0 ? `<text x="${(padL + i * groupW + groupW / 2).toFixed(1)}" y="${h - 10}" text-anchor="middle" fill="currentColor" fill-opacity="0.65" font-size="9.5">${i}h</text>` : ""}
                </g>
            `;
        }).join("");

        const trafficLine = sim.hours.map((hr, i) => {
            const cx = padL + i * groupW + groupW / 2;
            const cy = padT + plotH - (hr.traffic / maxTraffic) * plotH;
            return `${i === 0 ? "M" : "L"}${cx.toFixed(1)},${cy.toFixed(1)}`;
        }).join(" ");

        $("simChart").innerHTML = `
            <svg viewBox="0 0 ${w} ${h}" style="color:var(--text-muted);" aria-label="24-hour auto-scaling simulation chart">
                ${yGrid}
                ${bars}
                <path d="${trafficLine}" fill="none" stroke="#2563eb" stroke-width="2" stroke-linejoin="round" pointer-events="none" />
                <text x="${w - padR + 6}" y="${padT + 8}" fill="#2563eb" font-size="9.5">${maxTraffic}</text>
                <text x="${w - padR + 6}" y="${padT + plotH}" fill="#2563eb" font-size="9.5">0 rps</text>
            </svg>
        `;

        const chartBox = $("simChartBox");
        const tooltip = $("simTooltip");
        $("simChart").querySelectorAll(".sim-bar-group").forEach(g => {
            g.addEventListener("mouseenter", () => {
                const idx = Number(g.dataset.hour);
                const hr = sim.hours[idx];
                tooltip.innerHTML = `
                    <strong>${hr.label}</strong><br>
                    Traffic: <b>${hr.traffic} rps</b><br>
                    Required: <b>${hr.required}</b> · Running: <b>${hr.available}</b><br>
                    Utilization: <b>${hr.utilization}%</b><br>
                    Status: <b style="color:${hr.breach ? "#f87171" : "#34d399"}">${hr.breach ? "SLA BREACH" : "Healthy"}</b>
                `;
                tooltip.classList.add("show");
            });
            g.addEventListener("mousemove", e => {
                const rect = chartBox.getBoundingClientRect();
                tooltip.style.left = `${e.clientX - rect.left}px`;
                tooltip.style.top = `${e.clientY - rect.top - 10}px`;
            });
            g.addEventListener("mouseleave", () => tooltip.classList.remove("show"));
        });

        const modes = [
            { key: "fixed", label: "Fixed Peak" },
            { key: "reactive", label: "Reactive (1h lag)" },
            { key: "predictive", label: "Predictive (Look-Ahead)" }
        ];
        $("strategyCompareStrip").innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Scaling Policy</th>
                            <th class="num">Compute / mo</th>
                            <th class="num">Saving vs Fixed</th>
                            <th class="num">Waste %</th>
                            <th class="num">SLA Breaches</th>
                            <th class="num">Score</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${modes.map(m => {
                            const s = res.simulations[m.key];
                            const active = m.key === activeSimMode;
                            return `
                                <tr class="${active ? "best-row" : ""}">
                                    <td><strong>${escapeHtml(m.label)}</strong>${active ? ` <span class="badge badge-primary">Active</span>` : ""}</td>
                                    <td class="num">${formatINR(s.monthlyComputeCost, 0)}</td>
                                    <td class="num">${formatINR(s.monthlySaving, 0)} (${s.savingPct}%)</td>
                                    <td class="num">${s.wastePct}%</td>
                                    <td class="num">${s.breachHours === 0 ? `<span class="badge badge-success">0 hrs</span>` : `<span class="badge badge-danger">${s.breachHours} hrs</span>`}</td>
                                    <td class="num"><strong>${s.efficiencyScore}</strong></td>
                                </tr>
                            `;
                        }).join("")}
                    </tbody>
                </table>
            </div>
        `;

        $("hourlyTable").innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Hour</th>
                            <th class="num">Traffic (rps)</th>
                            <th class="num">Required</th>
                            <th class="num">Provisioned</th>
                            <th class="num">Utilization</th>
                            <th class="num">Cost / hr</th>
                            <th>SLA</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${sim.hours.map(hr => `
                            <tr class="${hr.breach ? "breach-row" : ""}">
                                <td>${hr.label}</td>
                                <td class="num">${hr.traffic}</td>
                                <td class="num">${hr.required}</td>
                                <td class="num">${hr.available}</td>
                                <td class="num">${hr.utilization}%</td>
                                <td class="num">${formatINR(hr.hourlyCost, 2)}</td>
                                <td>${hr.breach ? `<span class="badge badge-danger">Breach</span>` : `<span class="badge badge-success">OK</span>`}</td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `;
    }

    async function checkBackendAndLoadScenarios() {
        const pill = $("statusPill");
        const text = $("statusText");
        try {
            const res = await fetch(`${API_BASE}/health`);
            if (!res.ok) throw new Error("Health check failed");
            const data = await res.json();
            backendOnline = true;
            pill.className = "status-pill online";
            text.textContent = data.storage === "supabase" ? "Live · Supabase" : "Live · Local Store";
            await fetchScenarios();
        } catch (_) {
            backendOnline = false;
            pill.className = "status-pill offline";
            text.textContent = "Offline · Browser Mode";
            savedScenarios = JSON.parse(localStorage.getItem("cloudwise_scenarios") || "[]");
            renderScenarios();
        }
    }

    async function fetchScenarios() {
        try {
            const res = await fetch(`${API_BASE}/api/scenarios`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Failed to load scenarios");
            savedScenarios = data.scenarios || [];
            renderScenarios();
        } catch (err) {
            showToast("Could not load scenarios: " + err.message, "error");
        }
    }

    async function saveScenario() {
        if (!currentAnalysis && !runAnalysis()) return;
        const name = $("scenarioName").value.trim();
        if (!name) {
            showToast("Enter a scenario name before saving.", "warning");
            $("scenarioName").focus();
            return;
        }

        const payload = {
            name,
            users: currentAnalysis.input.users,
            storage: currentAnalysis.input.storage,
            transfer: currentAnalysis.input.transfer,
            traffic: currentAnalysis.input.traffic,
            os_control: currentAnalysis.input.os,
            on_campus: currentAnalysis.input.campus,
            scaling_strategy: activeSimMode,
            service_model: currentAnalysis.recommendation.serviceModel,
            deployment_model: currentAnalysis.recommendation.deploymentModel
        };

        const btn = $("saveBtn");
        btn.disabled = true;
        btn.textContent = "Saving…";

        try {
            if (backendOnline) {
                const res = await fetch(`${API_BASE}/api/scenarios`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || "Save failed");

                $("scenarioName").value = "";
                await fetchScenarios();
                await copyText(data.shareUrl, `Saved "${name}"! Share link copied.`);
            } else {
                const record = {
                    id: "local-" + Date.now(),
                    ...payload,
                    peak_traffic: currentAnalysis.metrics.peakTraffic,
                    cheapest_option: currentAnalysis.recommendation.cheapestOption,
                    cheapest_cost: currentAnalysis.recommendation.cheapestCost,
                    monthly_saving: currentAnalysis.simulations[activeSimMode].monthlySaving,
                    breach_hours: currentAnalysis.simulations[activeSimMode].breachHours,
                    created_at: new Date().toISOString()
                };
                savedScenarios.unshift(record);
                localStorage.setItem("cloudwise_scenarios", JSON.stringify(savedScenarios));
                $("scenarioName").value = "";
                renderScenarios();
                showToast(`Saved "${name}" locally (start server for share links).`, "success");
            }
        } catch (err) {
            showToast("Save error: " + err.message, "error");
        } finally {
            btn.disabled = false;
            btn.textContent = "Save & Get Share Link";
        }
    }

    async function seedDemoScenarios() {
        if (!backendOnline) {
            showToast("Start the CloudWise server to seed demo scenarios.", "warning");
            return;
        }
        try {
            const res = await fetch(`${API_BASE}/api/demo/seed`, { method: "POST" });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Seed failed");
            savedScenarios = data.scenarios || [];
            renderScenarios();
            if (data.added > 0) {
                showToast(`Loaded ${data.added} demo scenario(s)!`, "success");
                if (savedScenarios.length >= 2) compareScenarios();
            } else {
                showToast("Demo scenarios are already loaded.", "info");
            }
        } catch (err) {
            showToast("Failed to seed demos: " + err.message, "error");
        }
    }

    function loadScenarioIntoForm(item) {
        $("users").value = item.users;
        $("storage").value = item.storage;
        $("transfer").value = item.transfer;
        $("traffic").value = Array.isArray(item.traffic) ? item.traffic.join(",") : String(item.traffic);
        $("os").checked = Boolean(item.os_control ?? (item.service_model === "IaaS"));
        $("campus").checked = Boolean(item.on_campus ?? (item.deployment_model === "Private Cloud"));
        $("strategySelect").value = item.scaling_strategy || "reactive";
        $("template").value = "custom";
        document.querySelectorAll("#presetChips .preset-chip").forEach(b => b.classList.remove("active"));
        runAnalysis({ quiet: true });
        showToast(`Loaded "${item.name}" into simulator.`, "success");
        window.scrollTo({ top: 0, behavior: "smooth" });
    }

    async function deleteScenario(id, name) {
        try {
            if (backendOnline) {
                const res = await fetch(`${API_BASE}/api/scenarios/${encodeURIComponent(id)}`, {
                    method: "DELETE"
                });
                if (!res.ok) {
                    const data = await res.json();
                    throw new Error(data.error || "Delete failed");
                }
                await fetchScenarios();
            } else {
                savedScenarios = savedScenarios.filter(s => String(s.id) !== String(id));
                localStorage.setItem("cloudwise_scenarios", JSON.stringify(savedScenarios));
                renderScenarios();
            }
            showToast(`Deleted "${name}".`, "info");
        } catch (err) {
            showToast("Delete failed: " + err.message, "error");
        }
    }

    function renderScenarios() {
        const container = $("savedScenarios");
        if (savedScenarios.length === 0) {
            container.innerHTML = `
                <div class="empty-state">
                    No saved scenarios yet. Enter a name above or click <b>Load Demo Scenarios</b> to populate 3 sample workloads in one click.
                </div>
            `;
            updateCompareDropdowns();
            return;
        }

        container.innerHTML = `
            <div class="scenarios-grid">
                ${savedScenarios.map(item => {
                    const analysis = opt.analyze({
                        users: item.users,
                        storage: item.storage,
                        transfer: item.transfer,
                        traffic: item.traffic,
                        os: item.os_control ?? (item.service_model === "IaaS"),
                        campus: item.on_campus ?? (item.deployment_model === "Private Cloud"),
                        strategy: item.scaling_strategy || "reactive"
                    });
                    const peak = item.peak_traffic ?? (analysis.metrics ? analysis.metrics.peakTraffic : "—");
                    const cheapest = item.cheapest_cost ?? (analysis.recommendation ? analysis.recommendation.cheapestCost : 0);
                    const breaches = item.breach_hours ?? (analysis.activeSimulation ? analysis.activeSimulation.breachHours : 0);
                    const shareUrl = `${window.location.origin}/scenario.html?id=${encodeURIComponent(item.id)}`;

                    return `
                        <div class="scenario-card">
                            <div class="scenario-card-top">
                                <h3>${escapeHtml(item.name)}</h3>
                                <span class="badge ${breaches === 0 ? "badge-success" : "badge-warning"}">${escapeHtml(item.service_model)}</span>
                            </div>
                            <div class="scenario-meta">
                                <span>Users: <b>${Number(item.users).toLocaleString("en-IN")}</b></span>
                                <span>Peak: <b>${peak} rps</b></span>
                                <span>Lowest: <b>${formatINR(cheapest, 0)}/mo</b></span>
                                <span>SLA breach: <b>${breaches}h</b></span>
                            </div>
                            <div class="scenario-actions no-print">
                                <button type="button" class="btn btn-primary btn-sm" data-action="load" data-id="${escapeHtml(item.id)}">Load</button>
                                ${backendOnline ? `<a class="btn btn-secondary btn-sm" href="${escapeHtml(shareUrl)}" target="_blank" rel="noopener">Open View</a>` : ""}
                                ${backendOnline ? `<button type="button" class="btn btn-secondary btn-sm" data-action="copy" data-url="${escapeHtml(shareUrl)}">Copy Link</button>` : ""}
                                <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHtml(item.id)}" data-name="${escapeHtml(item.name)}">Delete</button>
                            </div>
                        </div>
                    `;
                }).join("")}
            </div>
        `;

        container.querySelectorAll("button[data-action]").forEach(btn => {
            btn.addEventListener("click", () => {
                const action = btn.dataset.action;
                const id = btn.dataset.id;
                if (action === "load") {
                    const found = savedScenarios.find(s => String(s.id) === String(id));
                    if (found) loadScenarioIntoForm(found);
                } else if (action === "copy") {
                    copyText(btn.dataset.url, "Shareable scenario link copied!");
                } else if (action === "delete") {
                    deleteScenario(id, btn.dataset.name);
                }
            });
        });

        updateCompareDropdowns();
    }

    function updateCompareDropdowns() {
        const s1 = $("scenarioOne");
        const s2 = $("scenarioTwo");
        const prev1 = s1.value;
        const prev2 = s2.value;

        const optionsHtml = savedScenarios.map(item =>
            `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`
        ).join("");

        s1.innerHTML = optionsHtml;
        s2.innerHTML = optionsHtml;

        if (savedScenarios.length > 0) {
            s1.value = savedScenarios.some(x => String(x.id) === prev1) ? prev1 : savedScenarios[0].id;
            if (savedScenarios.length > 1) {
                s2.value = savedScenarios.some(x => String(x.id) === prev2 && prev2 !== s1.value)
                    ? prev2
                    : savedScenarios[1].id;
            } else {
                s2.value = savedScenarios[0].id;
            }
        }
    }

    function analyzeSaved(item) {
        return opt.analyze({
            users: item.users,
            storage: item.storage,
            transfer: item.transfer,
            traffic: item.traffic,
            os: item.os_control ?? (item.service_model === "IaaS"),
            campus: item.on_campus ?? (item.deployment_model === "Private Cloud"),
            strategy: item.scaling_strategy || "reactive"
        });
    }

    function compareScenarios() {
        if (savedScenarios.length < 2) {
            showToast("Save or load at least 2 scenarios to compare.", "warning");
            return;
        }
        const id1 = $("scenarioOne").value;
        const id2 = $("scenarioTwo").value;
        if (id1 === id2) {
            showToast("Choose two different scenarios to compare.", "warning");
            return;
        }

        const s1 = savedScenarios.find(x => String(x.id) === String(id1));
        const s2 = savedScenarios.find(x => String(x.id) === String(id2));
        if (!s1 || !s2) return;

        const a1 = analyzeSaved(s1);
        const a2 = analyzeSaved(s2);
        const c1 = a1.recommendation.cheapestCost;
        const c2 = a2.recommendation.cheapestCost;
        const cheaper = c1 <= c2 ? s1.name : s2.name;
        const diff = Math.abs(c1 - c2);
        const pct = Math.max(c1, c2) > 0 ? (diff / Math.max(c1, c2)) * 100 : 0;

        $("comparisonResult").innerHTML = `
            <div class="winner-banner">
                <span>🏆 <b>${escapeHtml(cheaper)}</b> is more cost-efficient by <b>${formatINR(diff, 0)}/month</b> (${pct.toFixed(1)}% lower).</span>
                <span class="badge badge-success">${formatINR(diff * 12, 0)} / year delta</span>
            </div>
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Metric</th>
                            <th>${escapeHtml(s1.name)}</th>
                            <th>${escapeHtml(s2.name)}</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr>
                            <td>Active Users</td>
                            <td>${Number(s1.users).toLocaleString("en-IN")}</td>
                            <td>${Number(s2.users).toLocaleString("en-IN")}</td>
                        </tr>
                        <tr>
                            <td>Storage / Transfer</td>
                            <td>${s1.storage} GB / ${s1.transfer} GB</td>
                            <td>${s2.storage} GB / ${s2.transfer} GB</td>
                        </tr>
                        <tr>
                            <td>Peak / Avg Traffic</td>
                            <td>${a1.metrics.peakTraffic} / ${a1.metrics.avgTraffic} rps</td>
                            <td>${a2.metrics.peakTraffic} / ${a2.metrics.avgTraffic} rps</td>
                        </tr>
                        <tr>
                            <td>Service & Deployment</td>
                            <td>${escapeHtml(a1.recommendation.serviceModel)} · ${escapeHtml(a1.recommendation.deploymentModel)}</td>
                            <td>${escapeHtml(a2.recommendation.serviceModel)} · ${escapeHtml(a2.recommendation.deploymentModel)}</td>
                        </tr>
                        <tr>
                            <td>Scaling Policy</td>
                            <td>${escapeHtml(s1.scaling_strategy || "reactive")}</td>
                            <td>${escapeHtml(s2.scaling_strategy || "reactive")}</td>
                        </tr>
                        <tr>
                            <td>Cheapest Option</td>
                            <td><strong>${escapeHtml(a1.recommendation.cheapestOption)}</strong></td>
                            <td><strong>${escapeHtml(a2.recommendation.cheapestOption)}</strong></td>
                        </tr>
                        <tr>
                            <td>Cheapest Monthly Cost</td>
                            <td><strong style="color:${c1 <= c2 ? "var(--success)" : "var(--text)"}">${formatINR(c1, 2)}</strong></td>
                            <td><strong style="color:${c2 < c1 ? "var(--success)" : "var(--text)"}">${formatINR(c2, 2)}</strong></td>
                        </tr>
                        <tr>
                            <td>SLA Breach Hours / Day</td>
                            <td>${a1.activeSimulation.breachHours} hrs</td>
                            <td>${a2.activeSimulation.breachHours} hrs</td>
                        </tr>
                        <tr>
                            <td>Scaling Saving / Month</td>
                            <td>${formatINR(a1.activeSimulation.monthlySaving, 0)}</td>
                            <td>${formatINR(a2.activeSimulation.monthlySaving, 0)}</td>
                        </tr>
                    </tbody>
                </table>
            </div>
        `;
    }

    function downloadFile(filename, content, mimeType) {
        const blob = new Blob([content], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    }

    function exportJsonReport() {
        if (!currentAnalysis) return;
        downloadFile(
            `cloudwise-report-${new Date().toISOString().slice(0, 10)}.json`,
            JSON.stringify(currentAnalysis, null, 2),
            "application/json"
        );
        showToast("Downloaded JSON report.", "success");
    }

    function exportSimulationCsv() {
        if (!currentAnalysis) return;
        const sim = currentAnalysis.simulations[activeSimMode];
        const header = "Hour,TrafficRPS,RequiredInstances,ProvisionedInstances,UtilizationPct,HourlyCostINR,SLABreach\n";
        const rows = sim.hours.map(hr =>
            `${hr.label},${hr.traffic},${hr.required},${hr.available},${hr.utilization},${hr.hourlyCost},${hr.breach ? "YES" : "NO"}`
        ).join("\n");
        downloadFile(
            `cloudwise-simulation-${activeSimMode}.csv`,
            header + rows,
            "text/csv"
        );
        showToast(`Exported ${activeSimMode} simulation CSV.`, "success");
    }

    function bindEvents() {
        $("analyzeBtn").addEventListener("click", () => runAnalysis({ quiet: false }));
        $("saveBtn").addEventListener("click", saveScenario);
        $("seedDemoBtn").addEventListener("click", seedDemoScenarios);
        $("compareBtn").addEventListener("click", compareScenarios);
        $("themeToggleBtn").addEventListener("click", toggleTheme);
        $("exportReportBtn").addEventListener("click", exportJsonReport);
        $("exportCsvBtn").addEventListener("click", exportSimulationCsv);
        $("printBtn").addEventListener("click", () => window.print());

        $("template").addEventListener("change", e => {
            if (e.target.value !== "custom") {
                applyTemplate(e.target.value);
            } else {
                document.querySelectorAll("#presetChips .preset-chip").forEach(b => b.classList.remove("active"));
            }
        });

        document.querySelectorAll("#presetChips .preset-chip").forEach(btn => {
            btn.addEventListener("click", () => applyTemplate(btn.dataset.template));
        });

        $("targetSlider").addEventListener("input", e => {
            $("targetVal").textContent = `${e.target.value}%`;
            runAnalysis({ quiet: true });
        });

        ["users", "storage", "transfer", "strategySelect", "os", "campus"].forEach(id => {
            $(id).addEventListener("change", () => runAnalysis({ quiet: true }));
        });

        $("traffic").addEventListener("input", () => {
            $("template").value = "custom";
            document.querySelectorAll("#presetChips .preset-chip").forEach(b => b.classList.remove("active"));
            runAnalysis({ quiet: true });
        });

        document.querySelectorAll("#simModeTabs button").forEach(btn => {
            btn.addEventListener("click", () => {
                activeSimMode = btn.dataset.mode;
                syncSimModeButtons();
                if (currentAnalysis) renderSimulation(currentAnalysis);
            });
        });

        $("scenarioName").addEventListener("keydown", e => {
            if (e.key === "Enter") saveScenario();
        });
    }

    async function maybeLoadScenarioFromQuery() {
        const params = new URLSearchParams(window.location.search);
        const id = params.get("scenario");
        if (!id) return;
        try {
            const res = await fetch(`${API_BASE}/api/scenarios/${encodeURIComponent(id)}`);
            if (!res.ok) return;
            const scenario = await res.json();
            loadScenarioIntoForm(scenario);
        } catch (_) {
            // ignore silently
        }
    }

    initTheme();
    bindEvents();
    runAnalysis({ quiet: true });
    checkBackendAndLoadScenarios().then(maybeLoadScenarioFromQuery);
})();
