# Shuvam Banerji Seal — Portfolio

**Computational Chemist & AI Researcher**

Personal portfolio website showcasing research in computational chemistry, AI/ML, information retrieval, and full-stack engineering.

## 🔬 About

BS-MS student at IISER Kolkata (Chemistry Major, Computer Science Minor). Research spans DFT catalysis, RAG architectures, NLP/information retrieval, and molecular dynamics.

## 🚀 Features

- **Terminal-themed homepage** — Interactive shell with whoami, cat, ls commands
- **Seven themes** — Light, dark, CPK, pencil, cyanotype, sodium lamp and high contrast; follows the system setting until you pick one
- **3D CV world** — The CV as a walkable island at `/world/`, also readable as a plain list
- **Site search** — BM25 over every page, tool, paper and repository (press `/`)
- **Music Player** — Spotify-style player with 450+ tracks
- **Tools Suite** — 23 browser-based tools, including:
  - LLM Chat & Studio (OpenAI, Google Gemini, Groq)
  - PDF Studio (compress, merge, split, rotate, crop, watermark, sign or stamp, pages per sheet, extract text, OCR, passwords)
  - Image Studio (batch compress, resize, exact sizes, looks and adjustments, text watermark, colour palette, AVIF, save as one PDF)
  - Audio Studio (multi-track DAW with real-time waveform recording)
  - YouTube Downloader (via cobalt.tools, Y2Mate, SaveFrom)
  - Chemistry tools (equation balancer, pH calculator, molecular visualizer)
  - Research paper finder, unit converter, periodic table
- **Sound and motion** — Optional ambient music generated live with the Web Audio API (off by default), page transitions, scroll reveals and a molecular field on the home page. The speaker button in the navbar sets music and motion (Vivid, Calm or Off); devices set to reduce motion get Off.
- **E-Reader** — Document viewer with markdown and math rendering
- **3D Molecule Viewer** — Interactive molecular visualization
- **Responsive Design** — Works on desktop, tablet, and mobile

## 🛠 Tech Stack

- **Static Hosting:** GitHub Pages
- **Build Tool:** Vite 6
- **Frontend:** HTML, CSS, JavaScript (vanilla + ES modules)
- **3D Graphics:** Three.js, 3Dmol.js
- **Diagramming:** Mermaid.js
- **Audio:** Web Audio API, MediaRecorder API
- **PDF:** pdf-lib, pdf.js, tesseract.js
- **Icons:** Lucide
- **CI/CD:** GitHub Actions (auto-deploy on push)

## 🧪 Tests

```bash
# Basic file integrity tests
node tests/basic-tests.js

# Comprehensive HTML/CSS/JS tests
node tests/comprehensive-tests.js

# Build output verification (run right after `npx vite build`)
node tests/build-verification.js

# Design rules (plans/design-element.md)
node scripts/lint-design.js
```

## 📁 Structure

```
├── index.html              # Homepage with terminal + benzene orbitals
├── 404.html                # Not-found page with site search
├── pages/
│   ├── blog.html           # Blog listing
│   ├── blogs/              # Blog posts
│   ├── music.html          # Music player
│   ├── reader.html         # E-book reader
│   ├── resume.html         # Resume/CV
│   ├── tools.html          # Tools hub
│   └── tools/              # Individual tools
├── assets/
│   ├── css/                # 12 CSS files
│   ├── js/                 # JavaScript modules
│   └── img/                # Images and assets
├── public/world/           # 3D CV world
└── tests/                  # Test suites
```

## 🔗 Links

- **Website:** [shuvam-banerji-seal.github.io](https://shuvam-banerji-seal.github.io)
- **GitHub:** [@Shuvam-Banerji-Seal](https://github.com/Shuvam-Banerji-Seal)
- **LinkedIn:** [mastersbs](https://linkedin.com/in/mastersbs)
- **Email:** sbs22ms076@iiserkol.ac.in

---

*Built with Chemistry & Code*
