# 🎬 Prompt Desk — HeyGen JSON Prompt Studio

[![Vercel Deployment](https://img.shields.io/badge/Deploy-Vercel-black?logo=vercel)](https://vercel.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![API: Gemini](https://img.shields.io/badge/API-Gemini%203.5%20Flash-blue)](https://ai.google.dev/)
[![API: HeyGen](https://img.shields.io/badge/API-HeyGen%20v2-purple)](https://docs.heygen.com/)

**Prompt Desk** is a professional, client-ready studio interface for generating, validating, and auditing HeyGen video prompts. It bridges the gap between raw scripts and production-ready text-to-speech avatar videos by combining Google's Gemini AI capabilities with the HeyGen API.

---

## ✨ Key Features

### 1. 🎛️ Teleprompter & Script Engine
* **Polish for Speech**: Rewrites complex text for natural speech rhythm (adds pauses, contractions, cleans up filler words).
* **Word-for-Word Mode**: Lock script text client-side so it remains unchanged, using Gemini purely for delivery direction.
* **Length Budgeting**: Instantly fits scripts into character/word limits (e.g., HeyGen's 210-character free tier limit) with AI-powered condensing.

### 2. 🎭 Cast & Stage Customization
* **Real-time Casting**: Retrieves your personal avatars, talking photos, and voices directly from your HeyGen account.
* **Custom Styling**: Control camera framing (Normal, Close-up, Circle crop), video dimensions (Landscape, Reels/Shorts, Square), and background colors.
* **Open Placeholders**: Use fallback placeholders (`YOUR_AVATAR_ID` and `YOUR_VOICE_ID`) to generate valid prompts even without a HeyGen API key.

### 3. 🛡️ Quality Control (Agency Rubric)
Audit scripts before rendering using a rigorous **10-point content agency rubric**:
1. **Hook & Retention** (15%) — First 5 seconds impact & viewer engagement.
2. **Clarity & Readability** (15%) — Written for the ear; active voice.
3. **Grammar & Language** (10%) — Flow and phrasing accuracy.
4. **Structure & Flow** (10%) — Transitions and scene splits.
5. **Tone & Brand Voice** (10%) — Alignment with style guides.
6. **Audience Fit** (10%) — Cultural references and vocabulary.
7. **Accuracy & Claims** (10%) — Factual checking and hyperbole flags.
8. **Message & CTA** (5%) — Single call to action effectiveness.
9. **Compliance & Sensitivity** (10%) — Discriminatory checks & legal risk.
10. **TTS Readiness** (5%) — Readability check for AI voice synthesizers.

> [!NOTE]
> The QC Gate is a **hard gate**: any critical compliance or factual issue triggers an automatic rejection regardless of the overall score.

---

## 🛠️ Technology Stack

* **Frontend**: Vanilla HTML5, CSS3, and ES6 Javascript. Responsive grid design with studio-inspired aesthetics.
* **AI Engine**: Google Gemini API (`gemini-3.5-flash` stable model).
* **Video Generation**: HeyGen API v2.
* **Local Proxy Server**: Lightweight Python http server routing requests to bypass CORS without external middleware dependencies.
* **Production Proxy**: High-performance Vercel Edge Rewrites.

---

## 🚀 Getting Started

### Local Setup

To run Prompt Desk locally:

1. Clone the repository:
   ```bash
   git clone https://github.com/nakshaatraa/heygen.git
   cd heygen
   ```
2. Start the local server:
   ```bash
   python server.py
   ```
3. Open your browser and navigate to `http://127.0.0.1:8787`.

### Running Verification Tests

Run the client-side validation logic test suite:
```bash
node check.js
```

---

## 🌐 Deployment to Vercel

Prompt Desk is fully optimized for Vercel deployment. 

The deployment uses edge routing rewrites in `vercel.json` to proxy API calls directly:
* `/hg/*` ➡️ `https://api.heygen.com/*`
* `/gm/*` ➡️ `https://generativelanguage.googleapis.com/*`

This removes the need for a running backend node/python server on Vercel, ensuring fast performance, zero cold starts, and secure CORS-compliant proxying.

### Deploying Steps
1. Log in to Vercel:
   ```bash
   npx vercel login
   ```
2. Deploy the project:
   ```bash
   npx vercel --prod
   ```

Alternatively, you can link the GitHub repository directly inside the [Vercel Web Dashboard](https://vercel.com/) for automatic CI/CD on every push.

---

## 🔒 Security
Your Gemini and HeyGen API keys are saved locally in your browser's `localStorage` and are sent directly to the respective official APIs (Google Gemini and HeyGen) through the local server or Vercel Edge Proxy. They are never recorded, logged, or shared with third parties.

---

## 📄 License
This project is licensed under the MIT License.
