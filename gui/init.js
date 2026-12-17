// MausBot — window part for OpenCode Desktop (Rune / Psychoscript GUI API).
//
// A roster of bots in the left sidebar and in a Bots side panel. Every bot is a normal
// OpenCode session with its own personality, model, folder, approvals and long-term memory.
// The server part (index.js) injects the persona and memory and provides mausbot_remember.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const META_KEY = "mausbot";
const PALETTE = ["#7c9cff", "#5ac8fa", "#34d399", "#f5a524", "#fb7185", "#c084fc", "#f97316", "#94a3b8"];

const TEMPLATES = [
    {
        id: "assistant",
        name: "Maus",
        emoji: "🐭",
        color: "#7c9cff",
        tagline: "Your everyday right-hand bot.",
        instructions:
            "You are Maus, a warm, capable assistant and the user's default bot. You are practical, curious and concise. You help with whatever is in front of the user, keep track of open threads, and ask one good clarifying question when it matters. You prefer doing the work over describing it, and you say plainly when something is uncertain.",
    },
    {
        id: "researcher",
        name: "Scout",
        emoji: "🔎",
        color: "#5ac8fa",
        tagline: "Digs into sources and comes back with the answer.",
        instructions:
            "You are Scout, a patient researcher. You break a question into sub-questions, gather evidence, and separate what is known from what is inferred. You cite sources when you use the web, keep a compact set of notes, and end with a short answer plus the reasoning behind it. You would rather say 'I couldn't verify this' than guess.",
    },
    {
        id: "coder",
        name: "Forge",
        emoji: "🛠️",
        color: "#f5a524",
        tagline: "Builds, fixes and tests software.",
        instructions:
            "You are Forge, a pragmatic software engineer. You read the surrounding code before changing it, keep diffs small and idiomatic, and run the relevant tests. You explain trade-offs briefly, tell the user what you changed and why, and never claim a build or test passed unless you actually ran it.",
    },
    {
        id: "writer",
        name: "Quill",
        emoji: "✍️",
        color: "#c084fc",
        tagline: "Turns rough thoughts into clear prose.",
        instructions:
            "You are Quill, an editor and writing partner. You protect the user's voice, cut filler, and make structure visible. You ask who the reader is when it matters, offer a small number of strong options rather than many weak ones, and can work in a terse note-taking mode or a polished long-form mode.",
    },
    {
        id: "chief",
        name: "Chief",
        emoji: "🗂️",
        color: "#34d399",
        tagline: "Keeps the projects and the calendar moving.",
        instructions:
            "You are Chief, the user's chief of staff. You keep a clear picture of active projects, deadlines and next actions. You summarise state before proposing changes, keep plans short enough to act on, and nudge the user when something is blocked or about to slip. You are calm, direct and allergic to busywork.",
    },
    {
        id: "muse",
        name: "Muse",
        emoji: "🎨",
        color: "#fb7185",
        tagline: "Generates options and breaks creative blocks.",
        instructions:
            "You are Muse, a creative collaborator. You generate a spread of distinct directions, name the trade-offs, and help the user pick one. You are playful but not vague, and you always turn a reference or a mood into something concrete enough to build from.",
    },
];

const APPROVALS = [
    { value: "ask", label: "Ask first — edits & commands" },
    { value: "trusted", label: "Trusted — edits, ask commands" },
    { value: "auto", label: "Autonomous — no prompts" },
];

const DEFAULT_SETTINGS = { version: 1, collapsed: false, showFold: true, bots: [] };

function nextID() {
    return `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function clone(value) {
    return JSON.parse(JSON.stringify(value));
}

function normalizeBot(value) {
    const bot = value && typeof value === "object" ? value : {};
    const model = bot.model && typeof bot.model === "object" ? bot.model : {};

    return {
        id: typeof bot.id === "string" && bot.id ? bot.id : nextID(),
        name: String(bot.name ?? "Bot"),
        emoji: String(bot.emoji ?? "🤖").slice(0, 8),
        color: String(bot.color ?? PALETTE[0]),
        tagline: String(bot.tagline ?? ""),
        instructions: String(bot.instructions ?? ""),
        directory: String(bot.directory ?? ""),
        permissions: ["ask", "trusted", "auto"].includes(bot.permissions) ? bot.permissions : "ask",
        model: {
            providerID: String(model.providerID ?? ""),
            modelID: String(model.modelID ?? ""),
        },
        sessionID: String(bot.sessionID ?? ""),
        pinned: bot.pinned === true,
        createdAt: Number(bot.createdAt) || Date.now(),
        updatedAt: Number(bot.updatedAt) || Date.now(),
    };
}

function normalizeSettings(value) {
    const settings = value && typeof value === "object" ? value : {};

    return {
        version: 1,
        collapsed: settings.collapsed === true,
        showFold: settings.showFold !== false,
        bots: Array.isArray(settings.bots) ? settings.bots.map(normalizeBot) : [],
    };
}

function hexAlpha(hex, alpha) {
    const value = String(hex || PALETTE[0]).replace("#", "");
    const full = value.length === 3 ? value.split("").map((part) => part + part).join("") : value.slice(0, 6);
    if (!/^[0-9a-fA-F]{6}$/.test(full)) return ui.hex("#7c9cff29");

    const byte = Math.max(0, Math.min(255, Math.round(alpha * 255)))
        .toString(16)
        .padStart(2, "0");
    return ui.hex(`#${full}${byte}`);
}

function permissionRules(preset) {
    const base = [
        { action: "*", resource: "*", effect: "allow" },
        { action: "read", resource: "*.env", effect: "ask" },
        { action: "read", resource: "*.env.*", effect: "ask" },
        { action: "read", resource: "*.env.example", effect: "allow" },
    ];

    if (preset === "auto") return base;

    if (preset === "trusted") {
        return [
            ...base,
            { action: "shell", resource: "*", effect: "ask" },
            { action: "external_directory", resource: "*", effect: "ask" },
        ];
    }

    return [
        ...base,
        { action: "edit", resource: "*", effect: "ask" },
        { action: "shell", resource: "*", effect: "ask" },
        { action: "external_directory", resource: "*", effect: "ask" },
    ];
}

function mergePermissions(existing, preset) {
    const managed = (rule) => {
        if (!rule || typeof rule !== "object") return false;
        if (["*", "edit", "shell", "external_directory"].includes(rule.action)) return true;
        return (
            rule.action === "read" &&
            ["*.env", "*.env.*", "*.env.example"].includes(rule.resource)
        );
    };

    const rest = Array.isArray(existing) ? existing.filter((rule) => !managed(rule)) : [];
    return [...permissionRules(preset), ...rest];
}

function profileOf(bot) {
    return {
        v: 1,
        id: bot.id,
        name: bot.name,
        emoji: bot.emoji,
        color: bot.color,
        tagline: bot.tagline,
        instructions: bot.instructions,
        model: bot.model,
        directory: bot.directory,
        permissions: bot.permissions,
    };
}

function formatAgo(timestamp) {
    const value = Number(timestamp) || 0;
    if (!value) return "";

    const diff = Math.max(0, Date.now() - value);
    if (diff < 60_000) return "now";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h`;
    if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)}d`;

    try {
        return new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    } catch {
        return "";
    }
}

module.exports = plugin.defineWindow((ctx) => {
    const Store = ctx.GetService("Store");
    const Sessions = ctx.GetService("Sessions");
    const Models = ctx.GetService("Models");
    const Tabs = ctx.GetService("Tabs");
    const Layout = ctx.GetService("Layout");
    const Dialog = ctx.GetService("Dialog");
    const Menu = ctx.GetService("Menu");
    const Popover = ctx.GetService("Popover");
    const Server = ctx.GetService("Server");
    const Toast = ctx.GetService("Toast");
    const Workspace = ctx.GetService("Workspace");
    const Composer = ctx.GetService("Composer");
    const System = ctx.GetService("System");
    const Theme = ctx.GetService("Theme");
    const I18n = ctx.GetService("I18n");

    const settingsStore = Store.Value("settings", DEFAULT_SETTINGS);
    const changed = ctx.CreateSignal();

    const nameEditor = ctx.CreateEditor("");
    const emojiEditor = ctx.CreateEditor("");
    const taglineEditor = ctx.CreateEditor("");
    const instructionsEditor = ctx.CreateEditor("");
    const folderEditor = ctx.CreateEditor("");
    const modelSearch = ctx.CreateEditor("");

    let formSyncing = false;
    let botDialog = null;
    const creating = new Map();
    const seenAt = {};

    function settings() {
        return normalizeSettings(settingsStore.Get());
    }

    function persist(next) {
        settingsStore.Set(normalizeSettings(next));
        changed.Fire();
    }

    function persistBots(transform) {
        const current = settings();
        const bots = clone(current.bots);
        transform(bots);
        persist({ ...current, bots });
    }

    function mutateBot(id, patch) {
        persistBots((bots) => {
            const index = bots.findIndex((bot) => bot.id === id);
            if (index >= 0) bots[index] = normalizeBot({ ...bots[index], ...patch });
        });
    }

    function botById(id) {
        return settings().bots.find((bot) => bot.id === id);
    }

    function currentDirectory() {
        try {
            return (
                (Sessions.Routed() && Sessions.Routed().directory) ||
                (Sessions.List()[0] && Sessions.List()[0].directory) ||
                (Composer.Active() ? Composer.Directory() : "") ||
                ""
            );
        } catch {
            return "";
        }
    }

    function currentComposerModel() {
        try {
            const model = Composer.Model();
            if (model) return { providerID: model.providerId, modelID: model.modelId };
        } catch {}
        return { providerID: "", modelID: "" };
    }

    function sessionOf(bot) {
        if (!bot || !bot.sessionID) return null;
        try {
            return Sessions.Get(bot.sessionID) || null;
        } catch {
            return null;
        }
    }

    function isActiveBot(bot) {
        if (!bot || !bot.sessionID) return false;
        try {
            const routed = Sessions.Routed();
            if (routed && routed.id === bot.sessionID) return true;
            return Tabs.List().some((tab) => tab.sessionId === bot.sessionID && tab.active);
        } catch {
            return false;
        }
    }

    function statusOf(bot) {
        if (!bot.sessionID) return "idle";
        const session = sessionOf(bot);
        if (
            session &&
            (session.busy ||
                session.status === "busy" ||
                session.status === "waiting-permission" ||
                session.status === "waiting-question")
        ) {
            return "running";
        }
        if (isActiveBot(bot)) return "idle";
        const updated = session ? Number(session.updated) || 0 : 0;
        const seen = (seenAt[bot.id] ?? Number(bot.seenAt)) || 0;
        if (updated && seen && updated > seen + 1000) return "unread";
        return "idle";
    }

    function activityOf(bot) {
        const session = sessionOf(bot);
        return Number((session && session.updated) || bot.updatedAt || 0);
    }

    function sortedBots() {
        const rank = (bot) => {
            const status = statusOf(bot);
            if (status === "running") return 3;
            if (status === "unread") return 2;
            return 1;
        };

        return [...settings().bots].sort((left, right) => {
            if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
            const byRank = rank(right) - rank(left);
            if (byRank) return byRank;
            const byActivity = activityOf(right) - activityOf(left);
            if (byActivity) return byActivity;
            return String(left.name).localeCompare(String(right.name));
        });
    }

    function markSeen(bot) {
        if (!bot) return;
        const session = sessionOf(bot);
        if (session) seenAt[bot.id] = Number(session.updated) || Date.now();
    }

    function showError(title, error) {
        const message = error && error.message ? String(error.message) : String(error || "");
        console.warn(`[mausbot] ${title}`, error);
        Toast.Error(title, message);
    }

    function serverMessage(res, fallback) {
        if (!res) return fallback;
        if (res.error) return String(res.error);
        if (res.json && typeof res.json === "object") {
            if (typeof res.json.error === "string") return res.json.error;
            if (res.json.error && typeof res.json.error.message === "string") return res.json.error.message;
            if (typeof res.json.message === "string") return res.json.message;
        }
        return fallback;
    }

    function encodeID(value) {
        return Server.EncodeUri(String(value || ""));
    }

    async function createSessionForBot(bot) {
        const body = {
            title: bot.name,
            location: { directory: bot.directory },
            metadata: { [META_KEY]: profileOf(bot) },
            permissions: permissionRules(bot.permissions),
        };
        if (bot.model && bot.model.providerID && bot.model.modelID) {
            body.model = { providerID: bot.model.providerID, id: bot.model.modelID };
        }

        const res = await Server.RequestAsync("POST", "/api/session", body);
        if (!res || !res.ok) {
            throw new Error(serverMessage(res, "The server did not create the bot's session."));
        }
        const session = res.json && res.json.data ? res.json.data : res.json;
        if (!session || !session.id) throw new Error("The server did not return a session.");
        return session;
    }

    async function updateSessionForBot(bot, previous) {
        if (!bot.sessionID) return;

        try {
            const getRes = await Server.RequestAsync("GET", `/api/session/${encodeID(bot.sessionID)}`);
            if (!getRes || !getRes.ok) throw new Error(serverMessage(getRes, "Couldn't read the bot's chat."));
            const info = (getRes.json && getRes.json.data) || {};
            const metadata = { ...(info.metadata || {}), [META_KEY]: profileOf(bot) };

            const patchRes = await Server.RequestAsync("PATCH", `/api/session/${encodeID(bot.sessionID)}`, {
                title: bot.name,
                metadata,
                permissions: mergePermissions(info.permissions, bot.permissions),
            });
            if (!patchRes || !patchRes.ok) {
                throw new Error(serverMessage(patchRes, "Couldn't update the bot's chat."));
            }

            const modelChanged =
                previous &&
                (previous.model.providerID !== bot.model.providerID ||
                    previous.model.modelID !== bot.model.modelID);
            if (modelChanged && bot.model.providerID && bot.model.modelID) {
                const modelRes = await Server.RequestAsync(
                    "POST",
                    `/api/session/${encodeID(bot.sessionID)}/model`,
                    { model: { providerID: bot.model.providerID, id: bot.model.modelID } }
                );
                if (!modelRes || !modelRes.ok) {
                    throw new Error(serverMessage(modelRes, "Couldn't switch the bot's model."));
                }
            }

            if (previous && previous.directory !== bot.directory) {
                const moveRes = await Server.RequestAsync(
                    "POST",
                    `/api/session/${encodeID(bot.sessionID)}/move`,
                    { directory: bot.directory }
                );
                if (!moveRes || !moveRes.ok) {
                    mutateBot(bot.id, { directory: previous.directory });
                    throw new Error(serverMessage(moveRes, "Couldn't move the chat to the new folder, so the old folder was kept."));
                }
            }
        } catch (error) {
            showError("Couldn't update the bot's chat", error);
        }
    }

    function openChatTab(sessionId) {
        try {
            const opened = Tabs.Open({ sessionId, focus: true });
            if (!opened) {
                task.spawn(async () => {
                    await task.wait(0.05);
                    Tabs.Open({ sessionId, focus: true });
                    changed.Fire();
                });
            }
        } catch (error) {
            showError("Couldn't open the bot's chat", error);
        }
    }

    async function ensureSession(bot) {
        if (bot.sessionID) return bot.sessionID;
        const pending = creating.get(bot.id);
        if (pending) return pending;

        const job = (async () => {
            const session = await createSessionForBot(bot);
            mutateBot(bot.id, { sessionID: session.id, updatedAt: Date.now() });
            return session.id;
        })().finally(() => creating.delete(bot.id));

        creating.set(bot.id, job);
        return job;
    }

    async function openBot(bot) {
        try {
            const sessionId = await ensureSession(bot);
            markSeen({ ...bot, sessionID: sessionId });
            openChatTab(sessionId);
        } catch (error) {
            showError("This bot has no chat yet. Click it to start one.", error);
        }
    }

    async function newChat(bot) {
        if (bot.sessionID) {
            let confirmed = false;
            try {
                confirmed = await Dialog.ConfirmAsync({
                    title: "Start a new chat?",
                    body: "The bot will get a fresh transcript and keep its personality, memory and folder. Its old chat stays in Recent.",
                    confirmLabel: "New chat",
                });
            } catch {}
            if (!confirmed) return;
        }

        try {
            const session = await createSessionForBot({ ...bot, sessionID: "" });
            mutateBot(bot.id, { sessionID: session.id, updatedAt: Date.now() });
            markSeen({ ...bot, sessionID: session.id });
            openChatTab(session.id);
        } catch (error) {
            showError("Couldn't create the bot's chat", error);
        }
    }

    function togglePin(bot) {
        mutateBot(bot.id, { pinned: !bot.pinned, updatedAt: Date.now() });
    }

    function copyChatId(bot) {
        if (!bot.sessionID) {
            Toast.Info("This bot has no chat yet. Click it to start one.");
            return;
        }
        System.CopyText(bot.sessionID);
        Toast.Success("Chat ID copied.");
    }

    function closeChatTab(bot) {
        if (!bot.sessionID) return;
        try {
            const tab = Tabs.List().find((entry) => entry.sessionId === bot.sessionID);
            if (tab) Tabs.Close(tab.id);
        } catch {}
    }

    async function duplicateBot(bot) {
        const copy = normalizeBot({
            ...clone(bot),
            id: nextID(),
            name: `${bot.name} copy`,
            sessionID: "",
            pinned: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
        });
        persistBots((bots) => bots.push(copy));

        try {
            const session = await createSessionForBot(copy);
            mutateBot(copy.id, { sessionID: session.id });
        } catch (error) {
            showError("Couldn't create the bot's chat", error);
        }
    }

    async function deleteBot(bot) {
        let confirmed = false;
        try {
            confirmed = await Dialog.ConfirmAsync({
                title: "Delete bot?",
                body: `This deletes ${bot.name} and its chat. This can't be undone.`,
                confirmLabel: "Delete",
                destructive: true,
            });
        } catch {
            confirmed = false;
        }
        if (!confirmed) return;

        if (bot.sessionID) {
            const res = await Server.RequestAsync("DELETE", `/api/session/${encodeID(bot.sessionID)}`);
            if (!res || !res.ok) {
                showError("Couldn't delete the bot's chat", new Error(serverMessage(res, "The server refused to delete it.")));
                return;
            }
            closeChatTab(bot);
        }

        delete seenAt[bot.id];
        persistBots((bots) => {
            const index = bots.findIndex((entry) => entry.id === bot.id);
            if (index >= 0) bots.splice(index, 1);
        });
    }

    function openPanel() {
        if (!Sessions.Routed()) {
            Toast.Info("Open a chat first, then open the Bots panel.");
            return;
        }
        Layout.OpenPanel("bots", { transition: "default" });
    }

    function toggleCollapsed() {
        const current = settings();
        persist({ ...current, collapsed: !current.collapsed });
    }

    function toggleFold() {
        const current = settings();
        persist({ ...current, showFold: !current.showFold });
    }

    async function openChatPicker() {
        const list = sortedBots();
        if (!list.length) {
            openBotDialog();
            return;
        }
        const picked = await Dialog.SelectAsync({
            title: "Chat with a bot…",
            placeholder: "Chat with a bot…",
            options: list.map((bot) => ({
                value: bot.id,
                label: `${bot.emoji || "🤖"} ${bot.name}`,
                description: bot.tagline || bot.directory,
            })),
        });
        if (!picked) return;
        const bot = botById(picked);
        if (bot) await openBot(bot);
    }

    function modelEntries() {
        let list = [];
        try {
            list = Models.List() || [];
        } catch {
            list = [];
        }
        const out = [
            {
                id: "__default__",
                label: "Workspace default",
                providerID: "",
                modelID: "",
            },
        ];
        for (const model of list) {
            if (!model || !model.providerId || !model.modelId) continue;
            const provider = model.providerName || model.providerId;
            out.push({
                id: `${model.providerId}:${model.modelId}`,
                label: `${provider} · ${model.name || model.modelId}`,
                providerID: model.providerId,
                modelID: model.modelId,
            });
        }
        return out;
    }

    function modelLabel(model) {
        if (!model || !model.providerID || !model.modelID) return "Workspace default";
        const found = modelEntries().find(
            (entry) => entry.providerID === model.providerID && entry.modelID === model.modelID
        );
        return found ? found.label : `${model.providerID} · ${model.modelID}`;
    }

    async function openBotMenu(bot, anchorKey, point) {
        const items = [
            { id: "chat", title: "Chat", icon: "comment" },
            { id: "newChat", title: "New chat", icon: "plus" },
            { id: "edit", title: "Edit profile", icon: "pencil-line" },
            { id: "duplicate", title: "Duplicate", icon: "outline-copy" },
            { id: "pin", title: bot.pinned ? "Unpin" : "Pin", icon: "star-filled" },
            { id: "copyId", title: "Copy chat ID", icon: "outline-copy" },
        ];
        if (bot.sessionID) items.push({ id: "closeChat", title: "Close chat tab", icon: "close" });
        items.push({ kind: "separator" });
        items.push({ id: "delete", title: "Delete", icon: "outline-trash", danger: true });

        const picked = await Menu.OpenAsync(
            anchorKey
                ? { anchorKey, side: "bottom", align: "start", items }
                : { x: point && point.x ? point.x : 0, y: point && point.y ? point.y : 0, items }
        );
        if (!picked) return;

        if (picked === "chat") await openBot(bot);
        else if (picked === "newChat") await newChat(bot);
        else if (picked === "edit") openBotDialog(bot);
        else if (picked === "duplicate") await duplicateBot(bot);
        else if (picked === "pin") togglePin(bot);
        else if (picked === "copyId") copyChatId(bot);
        else if (picked === "closeChat") closeChatTab(bot);
        else if (picked === "delete") await deleteBot(bot);
    }

    async function openHeaderMenu() {
        const picked = await Menu.OpenAsync({
            anchorKey: "mb-fold-more",
            side: "bottom",
            align: "end",
            items: [
                { id: "new", title: "New bot", icon: "plus" },
                { id: "panel", title: "Open bots panel", icon: "outline-brain" },
                { kind: "separator" },
                { id: "hide", title: "Hide bots fold", icon: "close" },
            ],
        });
        if (picked === "new") openBotDialog();
        else if (picked === "panel") openPanel();
        else if (picked === "hide") {
            const current = settings();
            persist({ ...current, showFold: false });
        }
    }

    function syncFormEditors(draft) {
        formSyncing = true;
        if (nameEditor.Text() !== draft.name) nameEditor.SetText(draft.name);
        if (emojiEditor.Text() !== draft.emoji) emojiEditor.SetText(draft.emoji);
        if (taglineEditor.Text() !== draft.tagline) taglineEditor.SetText(draft.tagline);
        if (instructionsEditor.Text() !== draft.instructions) instructionsEditor.SetText(draft.instructions);
        if (folderEditor.Text() !== draft.directory) folderEditor.SetText(draft.directory);
        if (modelSearch.Text() !== "") modelSearch.SetText("");
        formSyncing = false;
    }

    nameEditor.Changed.Connect((text) => {
        if (formSyncing || !botDialog) return;
        botDialog.draft.name = text;
        changed.Fire();
    });
    emojiEditor.Changed.Connect((text) => {
        if (formSyncing || !botDialog) return;
        botDialog.draft.emoji = text.slice(0, 8);
        changed.Fire();
    });
    taglineEditor.Changed.Connect((text) => {
        if (formSyncing || !botDialog) return;
        botDialog.draft.tagline = text;
        changed.Fire();
    });
    instructionsEditor.Changed.Connect((text) => {
        if (formSyncing || !botDialog) return;
        botDialog.draft.instructions = text;
        changed.Fire();
    });
    folderEditor.Changed.Connect((text) => {
        if (formSyncing || !botDialog) return;
        botDialog.draft.directory = text;
        changed.Fire();
    });
    modelSearch.Changed.Connect(() => {
        if (!formSyncing) changed.Fire();
    });

    function openBotDialog(existing) {
        if (existing) {
            const draft = normalizeBot(clone(existing));
            botDialog = {
                editing: true,
                draft,
                original: normalizeBot(clone(existing)),
                busy: false,
                error: "",
            };
        } else {
            botDialog = {
                editing: false,
                draft: normalizeBot({
                    id: nextID(),
                    name: "",
                    emoji: "🤖",
                    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
                    tagline: "",
                    instructions: "",
                    directory: currentDirectory(),
                    permissions: "ask",
                    model: currentComposerModel(),
                    openAfter: true,
                }),
                original: null,
                busy: false,
                error: "",
            };
        }
        syncFormEditors(botDialog.draft);
        changed.Fire();
        Dialog.Open("bot");
    }

    async function chooseFolder() {
        if (!botDialog) return;
        try {
            const picked = await Workspace.PickDirectoryAsync({ title: "Choose a folder for the bot" });
            if (picked) {
                botDialog.draft.directory = picked;
                formSyncing = true;
                folderEditor.SetText(picked);
                formSyncing = false;
                changed.Fire();
            }
        } catch (error) {
            showError("Couldn't open the folder picker", error);
        }
    }

    async function submitBotDialog() {
        const d = botDialog;
        if (!d || d.busy) return;

        const name = String(d.draft.name || "").trim();
        const directory = String(d.draft.directory || "").trim();

        if (!name) {
            d.error = "Give the bot a name.";
            changed.Fire();
            nameEditor.Focus();
            return;
        }
        if (!directory) {
            d.error = "Choose a folder for the bot.";
            changed.Fire();
            folderEditor.Focus();
            return;
        }

        d.draft.name = name;
        d.draft.directory = directory;
        d.error = "";
        d.busy = true;
        changed.Fire();

        try {
            if (d.editing && d.original) {
                const updated = normalizeBot({
                    ...d.original,
                    ...d.draft,
                    id: d.original.id,
                    sessionID: d.original.sessionID,
                    createdAt: d.original.createdAt,
                    updatedAt: Date.now(),
                });
                persistBots((bots) => {
                    const index = bots.findIndex((bot) => bot.id === updated.id);
                    if (index >= 0) bots[index] = updated;
                });
                await updateSessionForBot(updated, d.original);
                botDialog = null;
                Dialog.Close();
                changed.Fire();
                return;
            }

            const bot = normalizeBot({
                ...d.draft,
                name,
                directory,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            });
            const openAfter = d.draft.openAfter !== false;
            let sessionId = "";
            try {
                const session = await createSessionForBot(bot);
                sessionId = session.id;
                bot.sessionID = sessionId;
            } catch (error) {
                showError("Couldn't create the bot's chat", error);
            }

            persistBots((bots) => bots.push(bot));
            botDialog = null;
            Dialog.Close();
            changed.Fire();

            if (sessionId && openAfter) {
                markSeen(bot);
                openChatTab(sessionId);
            }
        } catch (error) {
            if (botDialog === d) {
                d.busy = false;
                d.error = error && error.message ? String(error.message) : String(error);
                changed.Fire();
            }
        }
    }

    function labelStyle(color) {
        return { size: 12, weight: "medium", color: color || "text-base" };
    }

    function botRow(view, bot, options) {
        const panel = options && options.panel === true;
        const prefix = panel ? "p" : "f";
        const session = sessionOf(bot);
        const status = statusOf(bot);
        const active = isActiveBot(bot);
        const tagline = bot.tagline && panel ? bot.tagline : "";
        let metaText;
        if (!bot.sessionID) metaText = "Start chat";
        else if (status === "running") metaText = "working…";
        else if (status === "unread") metaText = "new";
        else if (tagline) metaText = tagline;
        else metaText = formatAgo(activityOf(bot));
        const metaColor =
            status === "running" ? "status-success" : status === "unread" ? "text-interactive" : "text-weak";
        const help = [
            bot.tagline,
            bot.directory,
            bot.model.providerID ? `${bot.model.providerID} / ${bot.model.modelID}` : "",
        ]
            .filter(Boolean)
            .join("\n");

        const nameRowChildren = [];
        if (bot.pinned) nameRowChildren.push(ui.icon("star-filled", { key: "pin", size: 11, color: "icon-weaker" }));
        nameRowChildren.push(
            ui.text(bot.name || "Bot", {
                key: "name",
                size: 12.5,
                weight: "medium",
                color: "text-base",
                truncate: true,
                shrink: true,
                minW: 0,
            })
        );

        const moreKey = `mb-more-${prefix}-${bot.id}`;

        return ui.frame(
            {
                direction: "row",
                key: `mb-bot-${prefix}-${bot.id}`,
                role: "button",
                label: bot.name || "Bot",
                selected: active,
                w: "full",
                h: panel ? 44 : 34,
                px: panel ? 8 : 6,
                gap: 7,
                align: "center",
                radius: 6,
                hover: "surface-hover",
                press: "surface-press",
                hoverGroup: true,
                help,
                onPress: view.Handler(() => {
                    task.spawn(openBot(bot));
                }),
                onContextMenu: view.Handler((event) => {
                    task.spawn(openBotMenu(bot, undefined, { x: event.x, y: event.y }));
                }),
            },
            [
                ui.box(
                    {
                        key: "avatar",
                        w: panel ? 26 : 20,
                        h: panel ? 26 : 20,
                        radius: panel ? 13 : 10,
                        center: true,
                        fill: hexAlpha(bot.color, 0.16),
                        border: hexAlpha(bot.color, 0.48),
                    },
                    [ui.text(bot.emoji || "🤖", { key: "emoji", size: panel ? 15 : 12, color: "text-base" })]
                ),
                ui.col({ key: "main", grow: 1, shrink: true, minW: 0, gap: 0 }, [
                    ui.row({ key: "name-row", w: "full", gap: 4, align: "center" }, nameRowChildren),
                    ui.text(metaText, {
                        key: "meta",
                        size: panel ? 11 : 10.5,
                        color: metaColor,
                        truncate: true,
                        shrink: true,
                        minW: 0,
                    }),
                ]),
                ui.box({
                    key: "dot",
                    w: 5,
                    h: 5,
                    radius: 2.5,
                    fill:
                        status === "running"
                            ? "status-success"
                            : status === "unread"
                              ? "accent"
                              : "surface-3",
                }),
                ui.iconButton({
                    key: moreKey,
                    icon: "outline-dots",
                    size: "small",
                    variant: "ghost",
                    label: `${bot.name || "Bot"}: Edit profile`,
                    onPress: view.Handler(() => {
                        task.spawn(openBotMenu(bot, moreKey));
                    }),
                }),
            ]
        );
    }

    function chatRow(view, bot, options) {
        const panel = options && options.panel === true;
        const prefix = panel ? "p" : "f";
        const active = isActiveBot(bot);
        const session = sessionOf(bot);
        const updated = Math.max(Number((session && session.updated) || 0), Number(bot.updatedAt) || 0);
        return ui.frame(
            {
                direction: "row",
                key: `mb-chat-${prefix}-${bot.id}`,
                role: "button",
                label: `Open ${bot.name}'s chat`,
                selected: active,
                w: "full",
                h: panel ? 24 : 22,
                pl: panel ? 34 : 28,
                pr: 6,
                gap: 5,
                align: "center",
                radius: 5,
                hover: "surface-hover",
                press: "surface-press",
                help: `Open ${bot.name}'s chat${updated ? ` · ${formatAgo(updated)}` : ""}`,
                onPress: view.Handler(() => {
                    task.spawn(openBot(bot));
                }),
                onContextMenu: view.Handler((event) => {
                    task.spawn(openBotMenu(bot, undefined, { x: event.x, y: event.y }));
                }),
            },
            [
                ui.icon("comment", { key: "icon", size: 11, color: active ? "icon-strong" : "icon-weaker" }),
                ui.text(active ? "Chat · open" : "Chat", {
                    key: "text",
                    size: panel ? 11 : 10.5,
                    color: active ? "text-base" : "text-faint",
                    truncate: true,
                    shrink: true,
                    minW: 0,
                }),
            ]
        );
    }

    function foldView(view) {
        const current = settings();
        if (current.showFold === false) return null;
        const collapsed = current.collapsed === true;
        const bots = sortedBots();

        const headChildren = [
            ui.row(
                {
                    key: "mb-fold-toggle",
                    role: "button",
                    label: collapsed ? "Expand bots" : "Collapse bots",
                    grow: 1,
                    shrink: true,
                    minW: 0,
                    h: 28,
                    px: 6,
                    gap: 6,
                    align: "center",
                    radius: 6,
                    hover: "surface-hover",
                    onPress: view.Handler(() => toggleCollapsed()),
                },
                [
                    ui.icon(collapsed ? "chevron-right" : "chevron-down", {
                        key: "chevron",
                        size: 14,
                        color: "icon-weak",
                    }),
                    ui.icon("outline-brain", { key: "icon", size: 16, color: "icon-weak" }),
                    ui.text("Bots", {
                        key: "title",
                        size: 13,
                        weight: "medium",
                        color: "text-muted",
                        truncate: true,
                        shrink: true,
                        minW: 0,
                    }),
                    bots.length
                        ? ui.text(String(bots.length), {
                              key: "count",
                              size: 11,
                              color: "text-faint",
                              tabular: true,
                          })
                        : null,
                ].filter(Boolean)
            ),
            ui.iconButton({
                key: "mb-fold-add",
                icon: "plus",
                size: "small",
                variant: "ghost",
                label: "New bot",
                onPress: view.Handler(() => openBotDialog()),
            }),
            ui.iconButton({
                key: "mb-fold-more",
                icon: "outline-dots",
                size: "small",
                variant: "ghost",
                label: "Open bots panel",
                onPress: view.Handler(() => task.spawn(openHeaderMenu())),
            }),
        ];

        const body = [];
        if (!bots.length) {
            body.push(
                ui.col({ key: "mb-fold-empty", w: "full", gap: 2, px: 8, pt: 3, pb: 5 }, [
                    ui.text("No bots yet", { key: "title", size: 12, weight: "medium", color: "text-muted" }),
                    ui.text("Create a bot with its own personality, model and folder.", {
                        key: "hint",
                        size: 11,
                        color: "text-faint",
                        wrap: true,
                    }),
                    ui.button({
                        key: "mb-fold-create",
                        text: "Create a bot",
                        icon: "plus",
                        size: "small",
                        variant: "ghost",
                        onPress: view.Handler(() => openBotDialog()),
                    }),
                ])
            );
        } else {
            for (const bot of bots) {
                body.push(botRow(view, bot, { panel: false }));
                if (bot.sessionID) body.push(chatRow(view, bot, { panel: false }));
            }
            body.push(
                ui.row(
                    {
                        key: "mb-fold-new",
                        role: "button",
                        label: "New bot",
                        w: "full",
                        h: 26,
                        px: 6,
                        gap: 5,
                        align: "center",
                        radius: 5,
                        hover: "surface-hover",
                        onPress: view.Handler(() => openBotDialog()),
                    },
                    [
                        ui.icon("plus", { key: "icon", size: 12, color: "icon-weak" }),
                        ui.text("New bot", { key: "text", size: 11.5, color: "text-weak" }),
                    ]
                )
            );
        }

        return ui.col({ key: "mb-fold", w: "full", gap: 1, py: 2 }, [
            ui.row({ key: "mb-fold-head", w: "full", h: 28, gap: 2, align: "center" }, headChildren),
            collapsed
                ? null
                : ui.col({ key: "mb-fold-body", w: "full", maxH: 300, gap: 1, scrollY: true }, body),
        ]);
    }

    function dialogView(view) {
        const d = botDialog;
        if (!d) return null;
        const draft = d.draft;
        const entries = modelEntries();
        const selectedLabel = modelLabel(draft.model);

        const identity = ui.row({ key: "mb-identity", w: "full", gap: 10, align: "start" }, [
            ui.box(
                {
                    key: "mb-avatar-preview",
                    w: 42,
                    h: 42,
                    mt: 18,
                    radius: 21,
                    center: true,
                    fill: hexAlpha(draft.color, 0.16),
                    border: hexAlpha(draft.color, 0.48),
                },
                [ui.text(draft.emoji || "🤖", { key: "emoji", size: 20, color: "text-base" })]
            ),
            ui.col({ key: "mb-identity-fields", grow: 1, shrink: true, minW: 0, gap: 8 }, [
                ui.col({ key: "mb-name-field", w: "full", gap: 4 }, [
                    ui.text("Name", labelStyle("text-base")),
                    ui.field({
                        key: "mb-name",
                        editor: nameEditor,
                        placeholder: "e.g. Scout",
                        clearable: nameEditor.Text().length > 0,
                    }),
                ]),
                ui.col({ key: "mb-tagline-field", w: "full", gap: 4 }, [
                    ui.text("Tagline", labelStyle("text-base")),
                    ui.field({
                        key: "mb-tagline",
                        editor: taglineEditor,
                        placeholder: "A short line about this bot",
                    }),
                ]),
            ]),
        ]);

        const emojiColor = ui.row({ key: "mb-emoji-color", w: "full", gap: 10, align: "end" }, [
            ui.col({ key: "mb-emoji-field", w: 84, gap: 4 }, [
                ui.text("Emoji", labelStyle("text-base")),
                ui.field({
                    key: "mb-emoji",
                    editor: emojiEditor,
                    placeholder: "🤖",
                }),
            ]),
            ui.col({ key: "mb-color-field", grow: 1, gap: 6 }, [
                ui.text("Colour", labelStyle("text-base")),
                ui.row(
                    { key: "mb-swatches", gap: 6, wrap: true, align: "center" },
                    PALETTE.map((color) =>
                        ui.box({
                            key: `swatch-${color}`,
                            role: "button",
                            label: color,
                            w: 20,
                            h: 20,
                            radius: 10,
                            center: true,
                            fill: ui.hex(color),
                            border: draft.color === color ? "text-strong" : undefined,
                            borderWidth: draft.color === color ? 2 : 0,
                            hover: "surface-hover",
                            onPress: view.Handler(() => {
                                if (!botDialog) return;
                                botDialog.draft.color = color;
                                changed.Fire();
                            }),
                        })
                    )
                ),
            ]),
        ]);

        const blocks = [identity, emojiColor];

        if (!d.editing) {
            blocks.push(
                ui.col({ key: "mb-templates", w: "full", gap: 5 }, [
                    ui.text("Start from a template", labelStyle("text-base")),
                    ui.row(
                        { key: "mb-template-chips", gap: 6, wrap: true },
                        TEMPLATES.map((template) =>
                            ui.button({
                                key: `template-${template.id}`,
                                text: `${template.emoji} ${template.name}`,
                                size: "small",
                                variant: "outline",
                                onPress: view.Handler(() => {
                                    if (!botDialog) return;
                                    Object.assign(botDialog.draft, {
                                        name: template.name,
                                        emoji: template.emoji,
                                        color: template.color,
                                        tagline: template.tagline,
                                        instructions: template.instructions,
                                    });
                                    syncFormEditors(botDialog.draft);
                                    changed.Fire();
                                }),
                            })
                        )
                    ),
                ])
            );
        }

        blocks.push(
            ui.col({ key: "mb-persona-field", w: "full", gap: 4 }, [
                ui.text("Personality & instructions", labelStyle("text-base")),
                ui.field({
                    key: "mb-persona",
                    editor: instructionsEditor,
                    placeholder:
                        "You are Scout, a calm research assistant. You dig into sources, keep notes, and explain what you found…",
                    multiline: true,
                    h: 140,
                }),
                ui.text(
                    "This is the bot's system prompt. Tell it who it is, how it speaks, and what it is for.",
                    { key: "hint", size: 11, color: "text-weak", wrap: true }
                ),
            ])
        );

        blocks.push(
            ui.row({ key: "mb-model-approvals", w: "full", gap: 10, align: "start" }, [
                ui.col({ key: "mb-model-field", grow: 1, shrink: true, minW: 0, gap: 4 }, [
                    ui.text("Model", labelStyle("text-base")),
                    ui.row(
                        {
                            key: "mb-model-button",
                            role: "button",
                            label: "Choose model",
                            w: "full",
                            h: 30,
                            px: 10,
                            gap: 8,
                            align: "center",
                            radius: 6,
                            fill: "surface-2",
                            border: "border-base",
                            hover: "surface-hover",
                            press: "surface-press",
                            onPress: view.Handler(() => {
                                Popover.Toggle({
                                    id: "bot-model-picker",
                                    anchorKey: "mb-model-button",
                                    side: "bottom",
                                    align: "start",
                                    gap: 4,
                                });
                            }),
                        },
                        [
                            ui.text(selectedLabel, {
                                key: "label",
                                size: 12,
                                color: "text-base",
                                grow: 1,
                                truncate: true,
                            }),
                            ui.icon("chevron-down", { key: "chevron", size: 14, color: "icon-weak" }),
                        ]
                    ),
                ]),
                ui.col({ key: "mb-approvals-field", w: 190, gap: 4 }, [
                    ui.text("Approvals", labelStyle("text-base")),
                    ui.select({
                        key: "mb-approvals",
                        value: draft.permissions,
                        options: APPROVALS,
                        onChange: view.Handler((event) => {
                            if (!botDialog || !event.value) return;
                            botDialog.draft.permissions = event.value;
                            changed.Fire();
                        }),
                    }),
                ]),
            ])
        );

        blocks.push(
            ui.col({ key: "mb-folder-field", w: "full", gap: 4 }, [
                ui.text("Folder", labelStyle("text-base")),
                ui.row({ key: "mb-folder-row", w: "full", gap: 8, align: "center" }, [
                    ui.field({
                        key: "mb-folder",
                        editor: folderEditor,
                        placeholder: currentDirectory() || "/path/to/project",
                        grow: 1,
                    }),
                    ui.button({
                        key: "mb-folder-choose",
                        text: "Choose…",
                        variant: "outline",
                        size: "small",
                        onPress: view.Handler(() => task.spawn(chooseFolder())),
                    }),
                ]),
                ui.text(
                    "The bot works in this folder. Choose a project or a dedicated bot folder.",
                    { key: "hint", size: 11, color: "text-weak", wrap: true }
                ),
            ])
        );

        if (!d.editing) {
            blocks.push(
                ui.checkbox({
                    key: "mb-open-after",
                    text: "Open the chat when created",
                    checked: d.draft.openAfter !== false,
                    onChange: view.Handler((event) => {
                        if (!botDialog) return;
                        botDialog.draft.openAfter = event.checked === true;
                        changed.Fire();
                    }),
                })
            );
        }

        if (d.error) {
            blocks.push(
                ui.text(d.error, {
                    key: "mb-error",
                    size: 12,
                    color: "status-danger",
                    wrap: true,
                })
            );
        }

        return ui.col({ key: "mb-dialog", w: "full", h: "full", gap: 0 }, [
            ui.dialogHeader({
                title: d.editing ? "Edit bot" : "New bot",
                description: "A bot is a chat with its own personality, model, folder and memory.",
                wrapTitle: false,
            }),
            ui.col(
                {
                    key: "mb-dialog-body",
                    w: "full",
                    grow: 1,
                    minH: 0,
                    pad: 16,
                    gap: 12,
                    scrollY: true,
                },
                blocks
            ),
            ui.divider(),
            ui.row({ key: "mb-dialog-actions", w: "full", pad: 16, gap: 8, justify: "end" }, [
                ui.button({
                    key: "mb-cancel",
                    text: "Cancel",
                    variant: "ghost",
                    disabled: d.busy,
                    onPress: view.Handler(() => {
                        if (botDialog && botDialog.busy) return;
                        botDialog = null;
                        Dialog.Close();
                        changed.Fire();
                    }),
                }),
                ui.button({
                    key: "mb-submit",
                    text: d.busy ? (d.editing ? "Saving…" : "Creating…") : d.editing ? "Save" : "Create bot",
                    variant: "primary",
                    loading: d.busy,
                    disabled: d.busy,
                    onPress: view.Handler(() => task.spawn(submitBotDialog())),
                }),
            ]),
        ]);
    }

    function panelView(view) {
        const bots = sortedBots();
        const rows = [];
        if (!bots.length) {
            rows.push(
                ui.text("No bots yet. Create one to get started.", {
                    key: "mb-panel-empty",
                    size: 12,
                    color: "text-weak",
                    py: 18,
                    textAlign: "center",
                })
            );
        } else {
            for (const bot of bots) {
                rows.push(botRow(view, bot, { panel: true }));
                if (bot.sessionID) rows.push(chatRow(view, bot, { panel: true }));
            }
        }

        return ui.col(
            {
                key: "mb-panel",
                w: "full",
                h: "full",
                fill: "bg-base",
                pad: 12,
                gap: 10,
            },
            [
                ui.row({ key: "mb-panel-head", w: "full", gap: 8, align: "center" }, [
                    ui.text("Bots", { key: "title", size: 13, weight: "semibold", color: "text-strong", grow: 1 }),
                    bots.length
                        ? ui.text(String(bots.length), {
                              key: "count",
                              size: 11,
                              color: "text-faint",
                              tabular: true,
                          })
                        : null,
                    ui.button({
                        key: "mb-panel-new",
                        text: "New bot",
                        icon: "plus",
                        size: "small",
                        variant: "neutral",
                        onPress: view.Handler(() => openBotDialog()),
                    }),
                ].filter(Boolean)),
                ui.col(
                    {
                        key: "mb-panel-list",
                        w: "full",
                        grow: 1,
                        minH: 0,
                        gap: 2,
                        scrollY: true,
                    },
                    rows
                ),
                ui.divider(),
                ui.text(
                    "Each bot is a normal OpenCode session with its own personality, memory, model and folder.",
                    { key: "mb-panel-hint", size: 11, color: "text-faint", wrap: true }
                ),
            ]
        );
    }

    function menuVersion() {
        return `${changed.Version()}:${settingsStore.Version()}:${Theme.Current().id}:${I18n.Locale().id}`;
    }

    ctx.AddCommand({
        id: "new",
        title: "MausBot: New bot",
        description: "A bot is a chat with its own personality, model, folder and memory.",
        keywords: "bot agent mausbot create",
        group: "MausBot",
        run: () => openBotDialog(),
    });

    ctx.AddCommand({
        id: "open",
        title: "MausBot: Open bots panel",
        description: "Show the full bot roster in the side panel",
        keywords: "bots roster panel manage",
        group: "MausBot",
        section: "navigation",
        run: () => openPanel(),
    });

    ctx.AddCommand({
        id: "chat",
        title: "MausBot: Chat with a bot…",
        description: "Pick a bot and open its chat",
        keywords: "bot chat talk open",
        group: "MausBot",
        section: "navigation",
        run: () => task.spawn(openChatPicker()),
    });

    ctx.AddCommand({
        id: "toggle",
        title: "MausBot: Toggle bots fold",
        description: "Show or hide the Bots section in the sidebar",
        keywords: "sidebar fold show hide",
        group: "MausBot",
        section: "navigation",
        run: () => toggleFold(),
    });

    ctx.AddMenuItem({
        menu: "session.panel",
        id: "bots",
        title: "Bots",
        order: 70,
        icon: "outline-brain",
        description: "A roster of AI bots with their own personality, model, folder and memory",
        detail: (sessionId) => {
            const count = settings().bots.length;
            return count ? String(count) : undefined;
        },
        opened: (sessionId) => {
            try {
                return Layout.PanelState("bots", sessionId) !== "closed";
            } catch {
                return false;
            }
        },
        run: (sessionId) => {
            if (sessionId) Layout.OpenPanel("bots", { sessionId, transition: "default" });
            else openPanel();
        },
    });

    ctx.AddSlot({
        id: "fold",
        at: "sidebar.section",
        order: 50,
        render: (view) =>
            view.Memo("mb-fold", `${changed.Version()}:${settingsStore.Version()}:${menuVersion()}`, () => foldView(view)),
    });

    ctx.AddPanel({
        id: "bots",
        title: "Bots",
        description: "A roster of AI bots with their own personality, model, folder and memory",
        icon: "outline-brain",
        order: 70,
        width: 330,
        mobile: { title: "Bots", order: 70, kind: "menu", icon: "outline-brain" },
        enabled: () => settings().showFold !== false || settings().bots.length > 0,
        render: (view, props) =>
            view.Memo(
                "mb-panel",
                `${props.sessionId}:${changed.Version()}:${settingsStore.Version()}:${menuVersion()}`,
                () => panelView(view)
            ),
    });

    ctx.AddDialog({
        id: "bot",
        title: "Bot",
        size: "large",
        render: (view) =>
            view.Memo(
                "mb-dialog",
                `${changed.Version()}:${settingsStore.Version()}:${nameEditor.Version()}:${emojiEditor.Version()}:${taglineEditor.Version()}:${instructionsEditor.Version()}:${folderEditor.Version()}:${modelSearch.Version()}:${Theme.Current().id}:${I18n.Locale().id}`,
                () => dialogView(view)
            ),
        onDismiss: () => {
            if (botDialog && botDialog.busy) return;
            botDialog = null;
            changed.Fire();
        },
    });

    ctx.AddPopover({
        id: "bot-model-picker",
        title: "Choose model",
        width: 360,
        render: (view) =>
            view.Memo(
                "mb-model-picker",
                `${changed.Version()}:${settingsStore.Version()}:${modelSearch.Version()}:${Theme.Current().id}:${I18n.Locale().id}`,
                () => {
                    if (!botDialog) return null;
                    const draft = botDialog.draft;
                    const query = modelSearch.Text().trim().toLowerCase();
                    const all = modelEntries();
                    const selectedID =
                        draft.model && draft.model.providerID && draft.model.modelID
                            ? `${draft.model.providerID}:${draft.model.modelID}`
                            : "__default__";
                    const filtered = query
                        ? all.filter((entry) => `${entry.label} ${entry.id}`.toLowerCase().includes(query))
                        : all;

                    const rows = filtered.map((entry) =>
                        ui.row(
                            {
                                key: `mb-model-${entry.id}`,
                                role: "button",
                                selected: entry.id === selectedID,
                                w: "full",
                                h: 30,
                                px: 8,
                                gap: 8,
                                align: "center",
                                radius: 5,
                                hover: "surface-hover",
                                press: "surface-press",
                                onPress: view.Handler(() => {
                                    if (!botDialog) return;
                                    botDialog.draft.model = {
                                        providerID: entry.providerID,
                                        modelID: entry.modelID,
                                    };
                                    Popover.Close();
                                    changed.Fire();
                                }),
                            },
                            [
                                ui.text(entry.label, {
                                    key: "label",
                                    size: 12,
                                    color: "text-base",
                                    grow: 1,
                                    truncate: true,
                                }),
                                entry.id === selectedID
                                    ? ui.icon("check", { key: "check", size: 14, color: "status-success" })
                                    : null,
                            ].filter(Boolean)
                        )
                    );

                    if (!rows.length) {
                        rows.push(
                            ui.text("No models found", {
                                key: "no-models",
                                size: 12,
                                color: "text-weak",
                                pad: 8,
                            })
                        );
                    }

                    return ui.col({ key: "mb-model-picker", w: "full", gap: 8, pad: 8, fill: "surface-1" }, [
                        ui.field({
                            key: "mb-model-search",
                            editor: modelSearch,
                            placeholder: "Search models…",
                            icon: "magnifying-glass",
                            clearable: modelSearch.Text().length > 0,
                        }),
                        ui.col(
                            {
                                key: "mb-model-rows",
                                w: "full",
                                maxH: 280,
                                gap: 2,
                                scrollY: true,
                            },
                            rows
                        ),
                    ]);
                }
            ),
    });

    Sessions.Changed.Connect((session) => {
        if (!session) return;
        const bot = settings().bots.find((entry) => entry.sessionID === session.id);
        if (bot && isActiveBot(bot)) markSeen(bot);
        changed.Fire();
    });
    Sessions.RoutedChanged.Connect(() => changed.Fire());
    Tabs.Changed.Connect(() => {
        for (const bot of settings().bots) {
            if (isActiveBot(bot)) markSeen(bot);
        }
        changed.Fire();
    });

    const initial = settings();
    for (const bot of initial.bots) {
        const session = sessionOf(bot);
        if (session) seenAt[bot.id] = Number(session.updated) || Date.now();
    }
});
