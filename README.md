# 🎬 Prompt Desk — HeyGen JSON Prompt Studio

[![Live Demo](https://img.shields.io/badge/🚀%20Live%20Demo-prompt--desk--studio.vercel.app-brightgreen?style=for-the-badge)](https://prompt-desk-studio.vercel.app/)
[![Vercel Deployment](https://img.shields.io/badge/Deploy-Vercel-black?logo=vercel&style=for-the-badge)](https://prompt-desk-studio.vercel.app/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](https://opensource.org/licenses/MIT)
[![API: Gemini](https://img.shields.io/badge/API-Gemini%203.5%20Flash-blue?logo=google&style=for-the-badge)](https://ai.google.dev/)
[![API: HeyGen](https://img.shields.io/badge/API-HeyGen%20v2-purple?logo=databricks&style=for-the-badge)](https://docs.heygen.com/)

> **🌐 Try it live → [prompt-desk-studio.vercel.app](https://prompt-desk-studio.vercel.app/)**

**Prompt Desk** is an elegant, client-ready studio interface designed to draft, refine, and generate production-ready video prompts for **HeyGen**. By combining the power of Google's **Gemini 3.5 Flash** with the **HeyGen v2 API**, Prompt Desk transforms raw scripts into perfectly structured, fully-validated JSON payloads for immediate video generation.

---

## 📸 Architecture & Data Flow

Prompt Desk operates entirely in the browser, using a local or edge proxy to bypass CORS restrictions. The following diagram illustrates how your script is transformed into a rendered video:

```mermaid
graph TD
    A[Raw Script / Notes] -->|Speech Polish / Verbatim Mode| B(Google Gemini 3.5 Flash)
    C[Cast & Stage Configuration] --> B
    B -->|AI Generation & Auto-Clamping| D[Validated HeyGen JSON Payload]
    D -->|Full Schema Validation & Fixes| E[Prompt Desk Studio Editor]
    E -->|Local Proxy / Vercel Edge Rewrites| F(HeyGen v2 API Server)
    F -->|Real-time Rendering & Status Polling| G[Finished MP4 Video Player]
    
    style B fill:#1A73E8,stroke:#fff,stroke-width:2px,color:#fff
    style D fill:#34A853,stroke:#fff,stroke-width:2px,color:#fff
    style F fill:#7B2CBF,stroke:#fff,stroke-width:2px,color:#fff
    style G fill:#E0392E,stroke:#fff,stroke-width:2px,color:#fff
```

---

## ✨ Key Features

### 1. 🎛️ Teleprompter & Script Engine
* **Polish for Speech**: AI-driven re-writing that optimizes complex sentences for natural verbal delivery, adds smart pacing punctuation (commas/periods), and strips out filler words.
* **Word-for-Word Mode**: Lock script text client-side so it remains completely unchanged, utilizing Gemini purely for background color palettes and avatar speed/emotion direction.
* **Length Budgeting**: Automatically condenses script length to fit specific constraints (such as HeyGen's 210-character free-tier limit) using a two-pass AI optimizer.

### 2. 🎭 Cast & Stage Customization
* **Real-time Casting List**: Securely fetches your personal avatars, talking photos, and voices directly from your HeyGen account.
* **Casting Previews**: View your avatar's profile image and listen to sample voice tracks before initiating a render.
* **Smart Placeholders**: Generate and copy clean prompt JSONs using placeholder IDs (`YOUR_AVATAR_ID` and `YOUR_VOICE_ID`) without needing a HeyGen API key.
* **Layout Controls**: Customize camera framing (Normal, Close-up, Circle crop), output dimensions (16:9 Landscape, 9:16 Shorts/Reels, 1:1 Square), and background colors.

### 3. ⚙️ Bulletproof Schema Validator
* **Auto-Clamping**: Restricts speech rates, pitch, and lengths according to exact API rules.
* **Color Correction**: Converts invalid background inputs to consistent CSS hex codes.
* **Pacing Splits**: Automatically splits scripts that exceed maximum scene duration limits into sequential, seamless scenes.

---

## 🛠️ Technology Stack

* **Frontend**: Pure Vanilla HTML5, CSS3 (featuring HSL variables, smooth transitions, and premium dark/light accents), and ES6 Javascript. **Zero heavy framework overhead.**
* **AI Engine**: Google Gemini API (`gemini-3.5-flash` stable model).
* **Video Generation**: HeyGen API v2.
* **Local Proxy Server**: Standard-library Python HTTP server to handle local routing and prevent CORS blocking.
* **Production Proxy**: High-performance Vercel Edge Rewrites.

---

## 🚀 Getting Started

### Local Development

1. **Clone the repository**:
   ```bash
   git clone https://github.com/nakshaatraa/prompt-desk.git
   cd prompt-desk
   ```

2. **Start the local proxy server**:
   ```bash
   python server.py
   ```
   *The server will boot on `http://127.0.0.1:8787` and automatically launch your default web browser.*

3. **Verify the logic test suite**:
   Verify core generator and validation logic by running the test assertions:
   ```bash
   node check.js
   ```

---

## 🌐 Deploying to Vercel

Prompt Desk is fully optimized for one-click Vercel deployments. It maps path proxies using edge rewrite rules in [vercel.json](file:///c:/Users/Nakshatra/Downloads/HEYGEN/vercel.json):
* `/hg/*` ➡️ `https://api.heygen.com/*`
* `/gm/*` ➡️ `https://generativelanguage.googleapis.com/*`

This removes the requirement for standard Node/Python backend servers in production, resulting in **zero cold-starts** and **optimal response speeds**.

### Deployment Command:
```bash
npx vercel --prod
```

---

## 🔒 Security First
Your Gemini and HeyGen API keys are saved locally in your browser's `localStorage` and are sent directly to the official Google Gemini and HeyGen API endpoints. Keys are never transmitted to, saved on, or logged by any third-party servers.

---

## 📄 License
This project is licensed under the MIT License.
