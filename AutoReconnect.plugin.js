/**
 * @name AutoReconnect
 * @author You
 * @description Automatically reconnects you to the last voice channel after a disconnect and returns you to your previous channel if someone moves you. Includes a toggle button in the user area, an option to ignore manual disconnects, and a configurable delay.
 * @version 3.0.0
 */

// Set this to false to disable all debug logs
const DEBUG = false;

module.exports = (() => {
    const config = {
        info: {
            name: "AutoReconnect",
            authors: [{ name: "You" }],
            version: "3.0.0",
            description: "Automatically reconnects to your last voice channel after a disconnect and returns you to your previous channel if someone else moves you.",
        }
    };

    const defaultSettings = {
        autoReconnectEnabled: true,      // master switch (ON by default)
        ignoreManualDisconnects: true,   // if true, do not reconnect on manual disconnect
        delayMs: 200                     // delay before reconnect / move-back in ms
    };

    return class AutoReconnect {
        constructor() {
            this.settings = Object.assign({}, defaultSettings);

            // old logic
            this.lastVoiceChannelId = null;
            this.lastGuildId = null;

            // new tracking for move detection
            this._lastVoiceState = null;     // previous voice state snapshot
            this.returningToChannel = null;  // { channelId, guildId } when plugin is moving you back

            this.patched = false;
            this.manualDisconnect = false;
            this.manualMove = false;         // true shortly after you click another voice channel yourself
            this.internalSelect = false;     // true while plugin calls selectVoiceChannel

            this.debug = DEBUG;

            this.buttonObserver = null;
        }

        // ---------- Helpers for logging ----------

        debugLog(...args) {
            if (!this.debug) return;
            console.log("[AutoReconnect]", ...args);
        }

        debugError(...args) {
            if (!this.debug) return;
            console.error("[AutoReconnect]", ...args);
        }

        getName() { return config.info.name; }
        getDescription() { return config.info.description; }
        getVersion() { return config.info.version; }
        getAuthor() { return config.info.authors[0].name; }

        load() {
            const saved = BdApi.getData(config.info.name, "settings");
            if (saved) {
                this.settings = Object.assign({}, defaultSettings, saved);
            }
            this.debugLog("Loaded settings:", this.settings);
        }

        saveSettings() {
            this.debugLog("Saving settings:", this.settings);
            BdApi.setData(config.info.name, "settings", this.settings);
        }

        start() {
            this.debugLog("Plugin started");
            this.patchVoiceStateLogic();
            this.mountToggleButton();
        }

        stop() {
            this.debugLog("Plugin stopped");
            this.unpatchVoiceStateLogic();
            this.unmountToggleButton();
        }

        // ============================================================
        // UI: toggle button in the user area
        // ============================================================

        updateToggleButtonText() {
            const btn = document.getElementById("AutoReconnectToggleButton");
            if (!btn) return;
            btn.textContent = this.settings.autoReconnectEnabled ? "AutoRC: ON" : "AutoRC: OFF";
        }

        createToggleButton() {
            // Avoid duplicates
            if (document.getElementById("AutoReconnectToggleContainer")) {
                this.debugLog("Toggle button container already exists; updating text only");
                this.updateToggleButtonText();
                return;
            }

            const userArea = document.querySelector('section[aria-label="User area"]');
            if (!userArea) {
                this.debugLog("User area section not found; cannot insert toggle button yet");
                return;
            }

            this.debugLog("Creating toggle button inside user area");

            const container = document.createElement("div");
            const button = document.createElement("button");

            container.id = "AutoReconnectToggleContainer";
            container.style.paddingTop = "8px";
            container.style.display = "flex";
            container.style.gap = "4px";

            // Use Discord's own button classes for styling where possible
            container.classList.add("container_e1958d", "actionButtons__85e3c");

            button.id = "AutoReconnectToggleButton";
            button.classList.add(
                "button__581d0",
                "buttonColor__7bad9",
                "button_b82d53",
                "colorBrand__27d57",
                "sizeSmall_da7d10",
                "grow__4c8a4"
            );

            button.style.cursor = "pointer";

            button.onclick = () => {
                this.settings.autoReconnectEnabled = !this.settings.autoReconnectEnabled;
                this.saveSettings();
                this.debugLog(
                    "User toggled autoReconnectEnabled via user-area button:",
                    this.settings.autoReconnectEnabled
                );
                this.updateToggleButtonText();
            };

            container.appendChild(button);
            userArea.insertBefore(container, userArea.lastChild);

            this.updateToggleButtonText();
            this.debugLog("Toggle button created and inserted");
        }

        mountToggleButton() {
            this.debugLog("Mounting toggle button into user area");
            this.createToggleButton();

            if (this.buttonObserver) {
                this.buttonObserver.disconnect();
                this.buttonObserver = null;
            }

            const root = document.body;
            if (!root) {
                this.debugLog("document.body not available; cannot observe for re-renders");
                return;
            }

            this.buttonObserver = new MutationObserver(() => {
                const userArea = document.querySelector('section[aria-label="User area"]');
                if (!userArea) return;

                if (!document.getElementById("AutoReconnectToggleContainer")) {
                    this.debugLog("User area re-rendered; recreate toggle button");
                    this.createToggleButton();
                }
            });

            this.buttonObserver.observe(root, { childList: true, subtree: true });
            this.debugLog("MutationObserver started for user area");
        }

        unmountToggleButton() {
            this.debugLog("Removing toggle button from user area");
            if (this.buttonObserver) {
                this.buttonObserver.disconnect();
                this.buttonObserver = null;
            }

            const container = document.getElementById("AutoReconnectToggleContainer");
            if (container && container.parentElement) {
                container.parentElement.removeChild(container);
                this.debugLog("Toggle button container removed");
            }
        }

        // ============================================================
        // Voice state logic
        // ============================================================

        patchVoiceStateLogic() {
            if (this.patched) {
                this.debugLog("Voice logic already patched; skipping");
                return;
            }

            const voiceStateStore = BdApi.Webpack.getModule(m => m.getVoiceState && m.getVoiceStates);
            const voiceActions = BdApi.Webpack.getModule(m => m.selectVoiceChannel && m.disconnect);

            if (!voiceStateStore || !voiceActions) {
                this.debugError(
                    "Failed to locate required voice modules.",
                    "voiceStateStore found:", !!voiceStateStore,
                    "voiceActions found:", !!voiceActions
                );
                return;
            }

            this.voiceStateStore = voiceStateStore;
            this.voiceActions = voiceActions;
            this.debugLog("Located voiceStateStore and voiceActions");

            // Mark manual disconnects
            BdApi.Patcher.before(config.info.name, voiceActions, "disconnect", () => {
                this.debugLog("Manual disconnect initiated by user");
                this.manualDisconnect = true;
                setTimeout(() => {
                    this.debugLog("Manual disconnect window expired; clearing manualDisconnect flag");
                    this.manualDisconnect = false;
                }, 3000);
            });

            // Mark manual moves (user clicking another voice channel)
            BdApi.Patcher.before(config.info.name, voiceActions, "selectVoiceChannel", (_, args) => {
                if (this.internalSelect) {
                    // Plugin-initiated move; do not treat as manual
                    this.debugLog("selectVoiceChannel called internally by plugin; not marking manual move");
                    return;
                }

                let targetChannelId = null;
                if (typeof args[0] === "string") {
                    targetChannelId = args[0];
                } else if (args[0] && typeof args[0] === "object") {
                    targetChannelId = args[0].channelId;
                }

                this.debugLog("Manual channel select detected. Target channel:", targetChannelId);
                this.manualMove = true;
                setTimeout(() => {
                    this.debugLog("Manual move window expired; clearing manualMove flag");
                    this.manualMove = false;
                }, 3000);
            });

            // Subscribe to voice updates
            const Dispatcher = BdApi.Webpack.getModule(m => m.dispatch && m.subscribe);
            if (!Dispatcher) {
                this.debugError("Failed to locate Dispatcher module");
                return;
            }

            this._listener = (payload) => {
                if (!payload || !payload.type) return;
                if (payload.type === "VOICE_STATE_UPDATES") {
                    try {
                        this.debugLog("Received VOICE_STATE_UPDATES event; evaluating reconnect/move-back conditions");
                        this.handleVoiceUpdate();
                    } catch (e) {
                        this.debugError("Error while handling VOICE_STATE_UPDATES:", e);
                    }
                }
            };

            Dispatcher.subscribe("VOICE_STATE_UPDATES", this._listener);
            this.Dispatcher = Dispatcher;
            this.patched = true;

            this.debugLog("Subscribed to VOICE_STATE_UPDATES and voice logic patched");
        }

        unpatchVoiceStateLogic() {
            if (!this.patched) {
                this.debugLog("Unpatch called, but voice logic was not patched");
                return;
            }

            if (this.Dispatcher && this._listener) {
                this.Dispatcher.unsubscribe("VOICE_STATE_UPDATES", this._listener);
                this.debugLog("Unsubscribed from VOICE_STATE_UPDATES");
            }

            BdApi.Patcher.unpatchAll(config.info.name);
            this.Dispatcher = null;
            this._listener = null;
            this.patched = false;

            this.debugLog("All patches for AutoReconnect cleared");
        }

        // Core: figure out if we joined / moved / disconnected
        handleVoiceUpdate() {
            if (!this.voiceStateStore) {
                this.debugLog("Cannot evaluate reconnect: voiceStateStore is unavailable");
                return;
            }

            const userId = this.getCurrentUserId();
            if (!userId) {
                this.debugLog("Cannot evaluate reconnect: current user id is unavailable");
                return;
            }

            let currentState = null;
            try {
                currentState = this.voiceStateStore.getVoiceStateForUser(userId);
            } catch {
                try {
                    const allStates = this.voiceStateStore.getVoiceStates();
                    currentState = allStates?.[userId];
                } catch (e2) {
                    this.debugError("Failed to read current voice state from store:", e2);
                }
            }

            const prevState = this._lastVoiceState;
            this._lastVoiceState = currentState ? { ...currentState } : null;

            this.debugLog("Prev voice state:", prevState, "Current voice state:", currentState);

            const prevChannelId = prevState?.channelId ?? null;
            const prevGuildId   = prevState?.guildId   ?? null;
            const currChannelId = currentState?.channelId ?? null;
            const currGuildId   = currentState?.guildId   ?? null;

            // Nothing interesting changed
            if (prevChannelId === currChannelId) {
                return;
            }

            // Joined a channel from no channel
            if (!prevChannelId && currChannelId) {
                this.handleJoin(currChannelId, currGuildId);
                return;
            }

            // Disconnected from a channel
            if (prevChannelId && !currChannelId) {
                this.handleDisconnect(prevChannelId, prevGuildId);
                return;
            }

            // Moved from one channel to another
            if (prevChannelId && currChannelId && prevChannelId !== currChannelId) {
                this.handleMove(prevChannelId, prevGuildId, currChannelId, currGuildId);
                return;
            }
        }

        // User joined a voice channel
        handleJoin(channelId, guildId) {
            this.debugLog("Detected join to voice channel:", channelId, "guild:", guildId);
            this.lastVoiceChannelId = channelId;
            this.lastGuildId = guildId;
        }

        // User disconnected from voice
        handleDisconnect(prevChannelId, prevGuildId) {
            this.debugLog("Detected disconnect from voice channel:", prevChannelId, "guild:", prevGuildId);

            // Respect "ignore manual disconnects" if this looks like a manual leave.
            if (this.manualDisconnect && this.settings.ignoreManualDisconnects) {
                this.debugLog(
                    "Manual disconnect detected and 'ignore manual disconnects' is enabled. " +
                    "Not attempting to reconnect and clearing remembered channel."
                );
                this.lastVoiceChannelId = null;
                this.lastGuildId = null;
                return;
            }

            if (!this.settings.autoReconnectEnabled) {
                this.debugLog("Auto-reconnect is disabled in settings; skipping reconnect attempt");
                return;
            }

            if (!prevChannelId) {
                this.debugLog(
                    "No previous channel known at disconnect; skipping reconnect attempt."
                );
                return;
            }

            this.lastVoiceChannelId = prevChannelId;
            this.lastGuildId = prevGuildId;

            let delay = parseInt(this.settings.delayMs, 10);
            if (isNaN(delay) || delay < 0) delay = 0;

            this.debugLog(
                `Scheduling reconnect in ${delay}ms to channel`,
                this.lastVoiceChannelId,
                "guildId:",
                this.lastGuildId
            );

            setTimeout(() => {
                this.performReconnect();
            }, delay);
        }

        // User was moved from prevChannelId -> newChannelId
        handleMove(prevChannelId, prevGuildId, newChannelId, newGuildId) {
            this.debugLog(
                "Detected move between voice channels. From:",
                prevChannelId,
                "To:",
                newChannelId
            );

            // If this move is the result of our own "return to previous channel", don't react again
            if (this.returningToChannel && newChannelId === this.returningToChannel.channelId) {
                this.debugLog(
                    "Move matches plugin-initiated returnToChannel; just updating state."
                );
                this.lastVoiceChannelId = newChannelId;
                this.lastGuildId = newGuildId;
                this.returningToChannel = null;
                return;
            }

            // Manual move (user clicked another channel)
            if (this.manualMove) {
                this.debugLog(
                    "Move is considered manual (user-initiated). " +
                    "Updating lastVoiceChannelId and not reverting."
                );
                this.lastVoiceChannelId = newChannelId;
                this.lastGuildId = newGuildId;
                return;
            }

            // If master switch is off, do nothing
            if (!this.settings.autoReconnectEnabled) {
                this.debugLog("AutoReconnect disabled; not reverting move.");
                this.lastVoiceChannelId = newChannelId;
                this.lastGuildId = newGuildId;
                return;
            }

            // At this point, it's a non-manual move => likely someone dragged you.
            let delay = parseInt(this.settings.delayMs, 10);
            if (isNaN(delay) || delay < 0) delay = 0;

            this.debugLog(
                `Non-manual move detected. Scheduling return to previous channel ${prevChannelId} in ${delay}ms`
            );

            setTimeout(() => {
                this.returnToPreviousChannel(prevChannelId, prevGuildId);
            }, delay);
        }

        // Reconnect after disconnect (old behaviour)
        performReconnect() {
            if (!this.voiceActions) {
                this.debugLog("Reconnect aborted: voiceActions module is unavailable");
                return;
            }
            if (!this.lastVoiceChannelId) {
                this.debugLog(
                    "Reconnect aborted: lastVoiceChannelId is missing (was likely cleared after disconnect)"
                );
                return;
            }

            this.debugLog(
                "Attempting to reconnect using selectVoiceChannel.",
                "channelId:", this.lastVoiceChannelId,
                "guildId:", this.lastGuildId
            );

            this.internalSelect = true;
            try {
                try {
                    if (this.lastGuildId) {
                        this.voiceActions.selectVoiceChannel(this.lastVoiceChannelId, this.lastGuildId);
                    } else {
                        this.voiceActions.selectVoiceChannel(this.lastVoiceChannelId);
                    }
                } catch (inner) {
                    this.debugLog(
                        "First selectVoiceChannel call failed during reconnect; retrying with options object:",
                        inner
                    );
                    const options = this.lastGuildId ? { guildId: this.lastGuildId } : {};
                    this.voiceActions.selectVoiceChannel({
                        channelId: this.lastVoiceChannelId,
                        ...options
                    });
                }

                this.debugLog("Reconnect call completed for channel:", this.lastVoiceChannelId);
            } catch (e) {
                this.debugError("Reconnect attempt failed with error:", e);
            } finally {
                this.internalSelect = false;
            }
        }

        // NEW: go back to the previous channel after someone moves you
        returnToPreviousChannel(channelId, guildId) {
            if (!this.voiceActions) {
                this.debugLog("Return-to-previous aborted: voiceActions module is unavailable");
                return;
            }
            if (!channelId) {
                this.debugLog(
                    "Return-to-previous aborted: no previous channelId supplied"
                );
                return;
            }

            this.debugLog(
                "Attempting to return to previous channel using selectVoiceChannel.",
                "channelId:", channelId,
                "guildId:", guildId
            );

            this.returningToChannel = { channelId, guildId: guildId || null };

            this.internalSelect = true;
            try {
                try {
                    if (guildId) {
                        this.voiceActions.selectVoiceChannel(channelId, guildId);
                    } else {
                        this.voiceActions.selectVoiceChannel(channelId);
                    }
                } catch (inner) {
                    this.debugLog(
                        "First selectVoiceChannel call failed during returnToPreviousChannel; retrying with options object:",
                        inner
                    );
                    const options = guildId ? { guildId } : {};
                    this.voiceActions.selectVoiceChannel({
                        channelId: channelId,
                        ...options
                    });
                }

                this.debugLog("Return-to-previous call completed for channel:", channelId);
            } catch (e) {
                this.debugError("Return-to-previous attempt failed with error:", e);
                this.returningToChannel = null;
            } finally {
                this.internalSelect = false;
            }
        }

        getCurrentUserId() {
            const userStore = BdApi.Webpack.getModule(m => m.getCurrentUser && m.getUser);
            if (!userStore) {
                this.debugLog("User store module not found; cannot obtain current user id");
                return null;
            }
            const user = userStore.getCurrentUser();
            if (!user) {
                this.debugLog("getCurrentUser returned null; user may not be ready yet");
                return null;
            }
            return user.id;
        }

        // ============================================================
        // Settings panel (styled using Discord theme variables)
        // ============================================================

        getSettingsPanel() {
            const panel = document.createElement("div");
            panel.style.padding = "16px";
            panel.style.display = "flex";
            panel.style.flexDirection = "column";
            panel.style.gap = "12px";
            panel.style.backgroundColor = "var(--background-secondary)";
            panel.style.color = "var(--header-primary)";
            panel.style.borderRadius = "8px";

            const title = document.createElement("div");
            title.textContent = "AutoReconnect Settings";
            title.style.fontSize = "16px";
            title.style.fontWeight = "600";
            title.style.marginBottom = "4px";
            title.style.color = "var(--header-primary)";
            panel.appendChild(title);

            const description = document.createElement("div");
            description.textContent = "Control how AutoReconnect behaves when you disconnect from or get moved between voice channels.";
            description.style.fontSize = "12px";
            description.style.color = "var(--text-muted)";
            description.style.marginBottom = "8px";
            panel.appendChild(description);

            const makeCheckboxRow = (labelText, initialValue, onChange) => {
                const row = document.createElement("label");
                row.style.display = "flex";
                row.style.alignItems = "center";
                row.style.gap = "8px";

                const checkbox = document.createElement("input");
                checkbox.type = "checkbox";
                checkbox.checked = initialValue;
                checkbox.onchange = () => onChange(checkbox.checked);

                const span = document.createElement("span");
                span.textContent = labelText;
                span.style.fontSize = "14px";
                span.style.color = "var(--header-primary)";

                row.appendChild(checkbox);
                row.appendChild(span);
                return row;
            };

            // Master enable
            const masterRow = makeCheckboxRow(
                "Enable automatic reconnection / move-back",
                this.settings.autoReconnectEnabled,
                (value) => {
                    this.settings.autoReconnectEnabled = value;
                    this.saveSettings();
                    this.updateToggleButtonText();
                    this.debugLog("Settings updated: autoReconnectEnabled =", value);
                }
            );

            // Ignore manual disconnects
            const ignoreManualRow = makeCheckboxRow(
                "Ignore manual disconnects (do not reconnect if you click Disconnect)",
                this.settings.ignoreManualDisconnects,
                (value) => {
                    this.settings.ignoreManualDisconnects = value;
                    this.saveSettings();
                    this.debugLog("Settings updated: ignoreManualDisconnects =", value);
                }
            );

            // Delay row
            const delayRow = document.createElement("div");
            delayRow.style.display = "flex";
            delayRow.style.alignItems = "center";
            delayRow.style.gap = "8px";

            const delayLabel = document.createElement("span");
            delayLabel.textContent = "Delay (ms) before reconnect / move-back:";
            delayLabel.style.fontSize = "14px";
            delayLabel.style.color = "var(--header-primary)";

            const delayInput = document.createElement("input");
            delayInput.type = "number";
            delayInput.min = "0";
            delayInput.step = "50";
            delayInput.value = this.settings.delayMs;
            delayInput.style.width = "100px";
            delayInput.style.padding = "4px 6px";
            delayInput.style.borderRadius = "4px";
            delayInput.style.border = "1px solid var(--background-tertiary)";
            delayInput.style.backgroundColor = "var(--background-primary)";
            delayInput.style.color = "var(--text-normal)";
            delayInput.onchange = () => {
                const val = parseInt(delayInput.value, 10);
                this.settings.delayMs = isNaN(val) || val < 0 ? 0 : val;
                delayInput.value = this.settings.delayMs;
                this.saveSettings();
                this.debugLog("Settings updated: delayMs =", this.settings.delayMs);
            };

            delayRow.appendChild(delayLabel);
            delayRow.appendChild(delayInput);

            panel.appendChild(masterRow);
            panel.appendChild(ignoreManualRow);
            panel.appendChild(delayRow);

            return panel;
        }
    };
})();
