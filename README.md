
# AutoReconnect (BetterDiscord Plugin)

Automatically reconnect to your **last voice channel** after a disconnect — with a configurable delay, optional manual-disconnect ignore, and a clean toggle button in the user area.

<p align="left">
  <a href="https://www.buymeacoffee.com/abskulaity" target="_blank">
    <img src="https://cdn.buymeacoffee.com/buttons/default-orange.png" alt="Buy Me A Coffee" height="41" width="174">
  </a>
</p>

> ⚠️ **Disclaimer:** BetterDiscord plugins violate Discord’s Terms of Service.  
> Use this plugin at your own risk. See https://betterdiscord.app/FAQ

---

## Features

- 🔁 Auto-reconnect to the last joined voice channel  
- 🎛 Toggle from the user area (`AutoRC: ON / OFF`)  
- 🔒 Optional: **ignore manual disconnects**  
- ⏱ Configurable reconnect **delay**  
- 🛠 Detailed debug logs  
- 🧩 Designed for easy community contributions  

---

## Installation

1. Install **BetterDiscord**.
2. Download `AutoReconnect.plugin.js`.
3. Place it in your BetterDiscord plugins directory:
   - **Windows:** `%appdata%\BetterDiscord\plugins`
   - **Linux:** `~/.config/BetterDiscord/plugins`
   - **macOS:** `~/Library/Application Support/BetterDiscord/plugins`
4. Restart Discord (or press `Ctrl+R`).
5. Enable the plugin in **User Settings → BetterDiscord → Plugins**.

---

## Quick Usage Guide

### Toggle on/off from the user area

At the bottom-left of Discord, you’ll see a button:

- `AutoRC: ON` – Auto-reconnect enabled  
- `AutoRC: OFF` – Disabled  

Click to toggle instantly — no menu diving required.

---

## Settings

Open:

**User Settings → BetterDiscord → Plugins → AutoReconnect → Settings**

You’ll find:

### ✔ Enable automatic reconnection  
Controls whether the plugin attempts reconnection at all.

### ✔ Ignore manual disconnects  
If enabled, clicking the red **Disconnect** button counts as intentional  
→ The plugin **will not** try to reconnect.

Turn this off if you *always* want to reconnect.

### ✔ Reconnect delay (milliseconds)  
How long to wait before reconnecting.

- `0` → immediate reconnect  
- `200` → recommended default  
- Higher values give transient network issues time to settle  

---

## Debugging

Set this at the top of the plugin file:
```js  
const DEBUG = true;  
```


This enables detailed internal logging so you can see exactly why the plugin is (or isn’t) reconnecting.

### 1. **Enable Developer Tools in BetterDiscord**

Before opening DevTools, make sure the setting is enabled:

**User Settings → BetterDiscord → Settings → Developer → Enable DevTools**

If this is OFF, the DevTools window won't open.

### 2. **Open DevTools**

Once DevTools is enabled:

-   **Windows / Linux:** `Ctrl + Shift + I`
    
-   **macOS:** `Cmd + Option + I`
    

Go to the **Console** tab.

All logs from this plugin start with:

`[AutoReconnect]` 

### 3. What to look for in logs

You’ll see descriptive messages such as:

-   **Tracking your voice channel**  
    `User is connected to a voice channel; remembering channelId: ...`
    
-   **Disconnect event detected**  
    `User disconnected; evaluating whether we should attempt an auto-reconnect.`
    
-   **Manual disconnect handling**  
    `Manual disconnect detected and 'ignore manual disconnects' is enabled. Not reconnecting.`
    
-   **Reconnect conditions**  
    `All conditions satisfied. Scheduling reconnect in XXXms to channel ...`
    
-   **Reconnect attempt**  
    `Attempting to reconnect using selectVoiceChannel...`  
    `Reconnect call completed successfully.`
    

These logs tell you exactly where the decision logic branches.

### 4. Reporting Debug Info

If you run into issues:

-   Toggle `DEBUG = true`
    
-   Reproduce the problem
    
-   Copy only the relevant `[AutoReconnect]` lines from the console
    
-   Include them in your GitHub issue or pull request
    

This makes troubleshooting _significantly_ easier for you and anyone contributing.
