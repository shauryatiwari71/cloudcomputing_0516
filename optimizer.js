// CloudWise Shared Optimization Engine (UMD: works in Node.js and the browser)
(function (root, factory) {
    if (typeof module === "object" && module.exports) {
        module.exports = factory();
    } else {
        root.CloudWiseOptimizer = factory();
    }
}(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const RATE = {
        small: { key: "small", name: "Small", vcpu: 2, ramGb: 4, capacity: 100, price: 4 },
        medium: { key: "medium", name: "Medium", vcpu: 4, ramGb: 8, capacity: 200, price: 8 },
        large: { key: "large", name: "Large", vcpu: 8, ramGb: 16, capacity: 400, price: 16 }
    };

    const DEFAULT_TARGET = 0.70;
    const HOURS_PER_MONTH = 720;
    const STORAGE_RATE_PER_GB = 2;   // ₹ per GB / month
    const TRANSFER_RATE_PER_GB = 5;  // ₹ per GB / month
    const PAAS_CAPACITY = 150;       // rps per PaaS unit
    const PAAS_HOURLY_PRICE = 6;     // ₹ per PaaS unit / hour
    const SAAS_PER_USER_MONTHLY = 150;
    const ON_PREM_CAPEX_PER_SERVER = 240000; // ₹ amortized over 36 months
    const ON_PREM_SERVER_CAPACITY = 280;     // rps effective per physical server
    const ON_PREM_OPEX_PER_SERVER = 3000;    // ₹ power, cooling, ops / month
    const KWH_PER_INSTANCE_HOUR = 0.12;      // estimated avg server slice power draw
    const KG_CO2_PER_KWH = 0.71;             // India grid average emission factor

    const TEMPLATES = {
        college: {
            id: "college",
            label: "College ERP",
            description: "Daytime campus portal with evening result checks",
            users: 1200,
            storage: 250,
            transfer: 120,
            os: false,
            campus: true,
            traffic: [20, 15, 10, 8, 12, 25, 50, 90, 120, 150, 180, 200, 220, 190, 160, 140, 180, 220, 250, 200, 150, 100, 60, 30]
        },
        food: {
            id: "food",
            label: "Food Delivery",
            description: "Strong lunch & dinner spikes across the city",
            users: 3500,
            storage: 400,
            transfer: 350,
            os: false,
            campus: false,
            traffic: [10, 8, 5, 5, 8, 15, 30, 50, 70, 100, 120, 150, 180, 160, 120, 100, 130, 180, 240, 300, 280, 200, 100, 40]
        },
        exam: {
            id: "exam",
            label: "Exam Results Spike",
            description: "Extreme 10 AM flash surge requiring predictive scaling",
            users: 8000,
            storage: 150,
            transfer: 900,
            os: true,
            campus: false,
            traffic: [15, 12, 10, 10, 15, 20, 40, 80, 160, 520, 680, 590, 420, 310, 240, 180, 140, 110, 90, 70, 55, 40, 25, 20]
        },
        saas: {
            id: "saas",
            label: "Steady B2B SaaS",
            description: "Predictable flat business-hours workload ideal for Reserved",
            users: 450,
            storage: 600,
            transfer: 220,
            os: false,
            campus: false,
            traffic: [85, 80, 78, 75, 80, 90, 105, 120, 130, 135, 138, 135, 132, 136, 138, 135, 130, 120, 110, 100, 95, 92, 88, 86]
        }
    };

    const PROVIDER_MULTIPLIERS = [
        { id: "aws", name: "AWS (ap-south-1)", region: "Mumbai", multiplier: 1.00, color: "#f59e0b", strength: "Broadest ecosystem & autoscaling" },
        { id: "azure", name: "Azure (Central India)", region: "Pune", multiplier: 0.96, color: "#2563eb", strength: "Strong enterprise & hybrid AD fit" },
        { id: "gcp", name: "GCP (asia-south1)", region: "Mumbai", multiplier: 0.92, color: "#10b981", strength: "Sustained-use discounts & analytics" },
        { id: "local", name: "Indian Sovereign Cloud", region: "Tier-4 DC", multiplier: 0.88, color: "#8b5cf6", strength: "Strict data residency & flat INR billing" }
    ];

    function clampTarget(target) {
        const num = Number(target);
        if (!Number.isFinite(num)) return DEFAULT_TARGET;
        return Math.min(0.90, Math.max(0.50, num));
    }

    function getInstanceType(peak) {
        if (peak <= 70) return "small";
        if (peak <= 140) return "medium";
        return "large";
    }

    function getInstances(trafficVal, capacity, target) {
        const t = clampTarget(target);
        if (trafficVal <= 0) return 1;
        return Math.max(1, Math.ceil(trafficVal / (capacity * t)));
    }

    function normalizeInput(raw) {
        const users = Number(raw.users);
        const storage = Number(raw.storage);
        const transfer = Number(raw.transfer);
        const traffic = Array.isArray(raw.traffic)
            ? raw.traffic.map(Number)
            : String(raw.traffic || "").split(",").map(v => Number(v.trim()));
        const os = Boolean(raw.os ?? raw.os_control);
        const campus = Boolean(raw.campus ?? raw.on_campus);
        const target = clampTarget(raw.target ?? raw.target_utilization ?? DEFAULT_TARGET);
        const strategy = ["reactive", "predictive", "fixed"].includes(raw.strategy ?? raw.scaling_strategy)
            ? (raw.strategy ?? raw.scaling_strategy)
            : "reactive";

        return { users, storage, transfer, traffic, os, campus, target, strategy };
    }

    function validateInput(raw) {
        const input = normalizeInput(raw);
        if (!Number.isFinite(input.users) || input.users < 1) {
            return { error: "Number of users must be at least 1." };
        }
        if (!Number.isFinite(input.storage) || input.storage < 0) {
            return { error: "Storage (GB) must be 0 or greater." };
        }
        if (!Number.isFinite(input.transfer) || input.transfer < 0) {
            return { error: "Data transfer (GB) must be 0 or greater." };
        }
        if (input.traffic.length !== 24 || input.traffic.some(v => !Number.isFinite(v) || v < 0)) {
            return { error: "Enter exactly 24 valid non-negative hourly traffic values." };
        }
        input.users = Math.round(input.users);
        return { data: input };
    }

    function simulateMode(traffic, instance, target, mode) {
        const required = traffic.map(v => getInstances(v, instance.capacity, target));
        const peakInstances = Math.max(...required);
        const hours = [];
        let currentReactive = 1;
        let totalInstanceHours = 0;
        let totalCapacity = 0;
        let unusedCapacity = 0;
        let breachHours = 0;
        let peakSlaGap = 0;

        for (let h = 0; h < 24; h++) {
            const demand = traffic[h];
            const needed = required[h];
            let available;

            if (mode === "fixed") {
                available = peakInstances;
            } else if (mode === "predictive") {
                // Proactive look-ahead: scale before a spike, keep a smooth 1-hour floor on drop
                const nextNeed = required[Math.min(23, h + 1)];
                available = Math.max(needed, nextNeed);
            } else {
                // Reactive autoscaling with 1-hour provisioning lag (faithful to CloudWise core)
                available = currentReactive;
            }

            const capacity = available * instance.capacity * target;
            const unused = Math.max(0, capacity - demand);
            const breach = available < needed;
            const utilization = capacity > 0 ? Math.min(100, (demand / capacity) * 100) : 0;

            totalInstanceHours += available;
            totalCapacity += capacity;
            unusedCapacity += unused;
            if (breach) {
                breachHours++;
                peakSlaGap = Math.max(peakSlaGap, needed - available);
            }

            hours.push({
                hour: h,
                label: `${String(h).padStart(2, "0")}:00`,
                traffic: demand,
                required: needed,
                available,
                capacity: Number(capacity.toFixed(1)),
                utilization: Number(utilization.toFixed(1)),
                breach,
                hourlyCost: Number((available * instance.price).toFixed(2))
            });

            currentReactive = needed;
        }

        const fixedDailyCost = peakInstances * 24 * instance.price;
        const dailyCost = totalInstanceHours * instance.price;
        const monthlyComputeCost = dailyCost * 30;
        const monthlySaving = Math.max(0, (fixedDailyCost - dailyCost) * 30);
        const savingPct = fixedDailyCost > 0 ? ((fixedDailyCost - dailyCost) / fixedDailyCost) * 100 : 0;
        const wastePct = totalCapacity > 0 ? (unusedCapacity / totalCapacity) * 100 : 0;
        const efficiencyScore = Math.max(
            0,
            Math.min(100, Math.round((100 - wastePct * 0.65) - (breachHours * 6)))
        );

        const fixedKwhMonthly = peakInstances * 24 * 30 * KWH_PER_INSTANCE_HOUR;
        const modeKwhMonthly = totalInstanceHours * 30 * KWH_PER_INSTANCE_HOUR;
        const kwhSavedMonthly = Math.max(0, fixedKwhMonthly - modeKwhMonthly);
        const co2SavedKgMonthly = kwhSavedMonthly * KG_CO2_PER_KWH;

        return {
            mode,
            peakInstances,
            instanceHoursDaily: totalInstanceHours,
            dailyCost: Number(dailyCost.toFixed(2)),
            monthlyComputeCost: Number(monthlyComputeCost.toFixed(2)),
            monthlySaving: Number(monthlySaving.toFixed(2)),
            savingPct: Number(savingPct.toFixed(1)),
            wastePct: Number(wastePct.toFixed(1)),
            breachHours,
            peakSlaGap,
            efficiencyScore,
            kwhSavedMonthly: Number(kwhSavedMonthly.toFixed(1)),
            co2SavedKgMonthly: Number(co2SavedKgMonthly.toFixed(1)),
            hours
        };
    }

    function buildInsights(input, peak, avgTraffic, spikiness, instance, options, simulations) {
        const tips = [];
        const reactive = simulations.reactive;
        const predictive = simulations.predictive;

        if (spikiness >= 2.2) {
            tips.push({
                level: "high",
                tag: "Auto-Scaling",
                title: "Use Predictive Auto-Scaling for spiky traffic",
                detail: `Peak traffic (${peak} rps) is ${spikiness.toFixed(1)}× your average (${avgTraffic.toFixed(0)} rps). Switching from Reactive to Predictive cuts SLA breaches from ${reactive.breachHours}h to ${predictive.breachHours}h/day while saving ₹${predictive.monthlySaving.toLocaleString("en-IN", { maximumFractionDigits: 0 })}/mo vs fixed peak.`
            });
        } else {
            tips.push({
                level: "medium",
                tag: "Commitment Discount",
                title: "Lock in Reserved Instances for steady demand",
                detail: `Your traffic is relatively steady (${spikiness.toFixed(1)}× peak-to-average). A 1-year Reserved IaaS plan saves ~40% compared to On-Demand compute.`
            });
        }

        if (input.transfer >= 250) {
            const cdnSaving = input.transfer * TRANSFER_RATE_PER_GB * 0.35;
            tips.push({
                level: "medium",
                tag: "Network",
                title: "Add a CDN edge cache to slash egress fees",
                detail: `Data transfer costs ₹${(input.transfer * TRANSFER_RATE_PER_GB).toLocaleString("en-IN")}/mo. Caching static assets at the edge typically cuts egress by ~35% (≈ ₹${cdnSaving.toLocaleString("en-IN", { maximumFractionDigits: 0 })}/mo saved).`
            });
        }

        if (input.storage >= 300) {
            const tierSaving = input.storage * STORAGE_RATE_PER_GB * 0.30;
            tips.push({
                level: "low",
                tag: "Storage",
                title: "Enable cold-tier lifecycle policies",
                detail: `With ${input.storage} GB stored, moving infrequently accessed backups/logs to archival tiers can reduce storage spend by ~30% (≈ ₹${tierSaving.toLocaleString("en-IN", { maximumFractionDigits: 0 })}/mo).`
            });
        }

        if (input.campus && spikiness >= 2.0) {
            tips.push({
                level: "high",
                tag: "Architecture",
                title: "Consider Hybrid Cloud Bursting",
                detail: "Keep sensitive records on-campus (Private Cloud) while bursting stateless peak traffic to Public Cloud to avoid overbuying local hardware."
            });
        }

        if (!input.os) {
            tips.push({
                level: "low",
                tag: "Operations",
                title: "Serverless / PaaS lowers maintenance overhead",
                detail: "Because OS-level control isn't required, PaaS eliminates patching, kernel tuning, and manual load balancer upkeep."
            });
        }

        return tips.slice(0, 4);
    }

    function computeBreakEven(options) {
        const months = [];
        const onDemand = options.find(o => o.id === "iaas_ondemand");
        const reserved = options.find(o => o.id === "iaas_reserved");
        const autoScaled = options.find(o => o.id === "iaas_autoscaled");
        const onPrem = options.find(o => o.id === "on_premise");

        let crossoverVsOnDemand = null;
        let crossoverVsAuto = null;

        for (let m = 0; m <= 36; m++) {
            const odCum = onDemand.total * m;
            const resCum = reserved.total * m;
            const autoCum = autoScaled.total * m;
            const opCum = onPrem.capexUpfront + (onPrem.monthlyRecurring * m);

            if (crossoverVsOnDemand === null && m > 0 && opCum <= odCum) {
                crossoverVsOnDemand = m;
            }
            if (crossoverVsAuto === null && m > 0 && opCum <= autoCum) {
                crossoverVsAuto = m;
            }

            months.push({
                month: m,
                iaasOnDemand: Number(odCum.toFixed(0)),
                iaasReserved: Number(resCum.toFixed(0)),
                iaasAutoScaled: Number(autoCum.toFixed(0)),
                onPremise: Number(opCum.toFixed(0))
            });
        }

        return {
            months,
            crossoverVsOnDemand,
            crossoverVsAuto
        };
    }

    function analyze(raw) {
        const validation = validateInput(raw);
        if (validation.error) return { error: validation.error };

        const input = validation.data;
        const peak = Math.max(...input.traffic);
        const minTraffic = Math.min(...input.traffic);
        const avgTraffic = input.traffic.reduce((a, b) => a + b, 0) / 24;
        const spikiness = avgTraffic > 0 ? peak / avgTraffic : 1;

        const instanceKey = getInstanceType(peak);
        const instance = RATE[instanceKey];
        const peakInstances = getInstances(peak, instance.capacity, input.target);

        const serviceModel = input.os ? "IaaS" : "PaaS";
        const serviceReason = input.os
            ? "OS-level control is required (custom runtime, kernel tuning, or legacy software)."
            : "OS-level control is not required, so managed PaaS speeds up deployment and reduces ops work.";

        let deploymentModel = input.campus ? "Private Cloud" : "Public Cloud";
        let deploymentNote = input.campus
            ? "Sensitive data must remain on campus for compliance and residency."
            : "Public cloud offers elastic global capacity with zero upfront hardware risk.";
        if (input.campus && spikiness >= 2.2) {
            deploymentNote += " Hybrid burst recommended to handle peak surges cheaply.";
        }

        const simulations = {
            fixed: simulateMode(input.traffic, instance, input.target, "fixed"),
            reactive: simulateMode(input.traffic, instance, input.target, "reactive"),
            predictive: simulateMode(input.traffic, instance, input.target, "predictive")
        };
        const activeSim = simulations[input.strategy];

        const storageCost = input.storage * STORAGE_RATE_PER_GB;
        const transferCost = input.transfer * TRANSFER_RATE_PER_GB;

        const iaasOnDemandCompute = peakInstances * instance.price * HOURS_PER_MONTH;
        const iaasReservedCompute = iaasOnDemandCompute * 0.60;
        const iaasAutoCompute = activeSim.monthlyComputeCost;
        const paasUnits = getInstances(peak, PAAS_CAPACITY, input.target);
        const paasCompute = paasUnits * PAAS_HOURLY_PRICE * HOURS_PER_MONTH;
        const saasCompute = input.users * SAAS_PER_USER_MONTHLY;

        const onPremServers = Math.max(1, Math.ceil(peak / ON_PREM_SERVER_CAPACITY));
        const onPremCapexUpfront = onPremServers * ON_PREM_CAPEX_PER_SERVER;
        const onPremAmortized = onPremCapexUpfront / 36;
        const onPremOpex = onPremServers * ON_PREM_OPEX_PER_SERVER;
        const onPremCompute = onPremAmortized + onPremOpex;

        const options = [
            {
                id: "iaas_ondemand",
                name: "IaaS On-Demand",
                badge: "Flexible",
                compute: iaasOnDemandCompute,
                note: `${peakInstances} × ${instance.name} @ ₹${instance.price}/hr × 720h`
            },
            {
                id: "iaas_reserved",
                name: "IaaS Reserved (1-Yr)",
                badge: "40% off compute",
                compute: iaasReservedCompute,
                note: "1-year commitment discount on peak capacity"
            },
            {
                id: "iaas_autoscaled",
                name: `IaaS Auto-Scaled (${input.strategy})`,
                badge: "Elastic",
                compute: iaasAutoCompute,
                note: `${activeSim.instanceHoursDaily} inst-hrs/day × ₹${instance.price}/hr × 30d`
            },
            {
                id: "paas",
                name: "PaaS (Managed)",
                badge: "Low Ops",
                compute: paasCompute,
                note: `${paasUnits} × PaaS unit @ ₹${PAAS_HOURLY_PRICE}/hr × 720h`
            },
            {
                id: "saas",
                name: "SaaS (Per-User)",
                badge: "Turnkey",
                compute: saasCompute,
                note: `${input.users} users × ₹${SAAS_PER_USER_MONTHLY}/user/mo`
            },
            {
                id: "on_premise",
                name: "On-Premise",
                badge: `${onPremServers} server${onPremServers > 1 ? "s" : ""}`,
                compute: onPremCompute,
                capexUpfront: onPremCapexUpfront,
                monthlyRecurring: onPremOpex + storageCost + transferCost,
                note: `(₹${(onPremCapexUpfront).toLocaleString("en-IN")} ÷ 36m) + ₹${onPremOpex.toLocaleString("en-IN")} ops`
            }
        ].map(opt => {
            const total = opt.compute + storageCost + transferCost;
            return {
                ...opt,
                compute: Number(opt.compute.toFixed(2)),
                storage: Number(storageCost.toFixed(2)),
                transfer: Number(transferCost.toFixed(2)),
                total: Number(total.toFixed(2))
            };
        }).sort((a, b) => a.total - b.total);

        const cheapest = options[0];
        const priciest = options[options.length - 1];
        options.forEach(opt => {
            opt.deltaVsCheapest = Number((opt.total - cheapest.total).toFixed(2));
            opt.sharePct = priciest.total > 0 ? Number(((opt.total / priciest.total) * 100).toFixed(1)) : 0;
        });

        const baseMonthly = Math.min(
            options.find(o => o.id === "iaas_autoscaled").total,
            options.find(o => o.id === "iaas_reserved").total
        );
        const providers = PROVIDER_MULTIPLIERS.map(p => ({
            ...p,
            estimatedMonthly: Number((baseMonthly * p.multiplier).toFixed(2)),
            estimatedAnnual: Number((baseMonthly * p.multiplier * 12).toFixed(2))
        })).sort((a, b) => a.estimatedMonthly - b.estimatedMonthly);

        const breakEven = computeBreakEven(options);
        const insights = buildInsights(input, peak, avgTraffic, spikiness, instance, options, simulations);

        return {
            input,
            metrics: {
                peakTraffic: peak,
                minTraffic,
                avgTraffic: Number(avgTraffic.toFixed(1)),
                spikiness: Number(spikiness.toFixed(2)),
                peakInstances,
                paasUnits,
                onPremServers,
                storageCost: Number(storageCost.toFixed(2)),
                transferCost: Number(transferCost.toFixed(2))
            },
            recommendation: {
                serviceModel,
                serviceReason,
                deploymentModel,
                deploymentNote,
                instance,
                cheapestOption: cheapest.name,
                cheapestCost: cheapest.total,
                maxSavingsVsWorst: Number((priciest.total - cheapest.total).toFixed(2))
            },
            options,
            simulations,
            activeSimulation: activeSim,
            providers,
            breakEven,
            insights
        };
    }

    return {
        RATE,
        TEMPLATES,
        DEFAULT_TARGET,
        HOURS_PER_MONTH,
        getInstanceType,
        getInstances,
        validateInput,
        analyze
    };
}));
