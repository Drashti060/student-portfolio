const puppeteer = require("puppeteer");
const User = require("../models/User");
const Portfolio = require("../models/Portfolio");

// Helper to safely get the current user's ID regardless of auth strategy
const getUserId = (req) => {
    return req.user ? req.user._id : (req.session && req.session.user ? req.session.user._id : null);
};

// ===============================
// Show Template Selection Page
// ===============================
exports.getTemplatesPage = (req, res) => {
    res.render("templates/templates");
};

// ===============================
// Save Selected Template
// ===============================
exports.saveSelectedTemplate = async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.redirect("/login");

        const chosenTheme = req.body.selectedTheme || req.body.template || "templateB";

        await Portfolio.findOneAndUpdate(
            { user: userId },
            { selectedTheme: chosenTheme },
            { new: true, upsert: true }
        );

        // If saved from Template B's "Save to Dashboard" button, return to Dashboard
        if (req.path === "/portfolio/save-template") {
            return res.redirect("/dashboard?showcaseSaved=true");
        }

        const user = await User.findById(userId);
        res.redirect("/portfolio/" + encodeURIComponent(user.name));
    } catch (err) {
        console.error("Template Selection Error:", err);
        res.send("Error Selecting Template");
    }
};

// ===============================
// Direct Preview: Template A (Logged-in User)
// ===============================
exports.renderTemplateA = async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.redirect("/login");

        const portfolio = await Portfolio.findOne({ user: userId });
        if (!portfolio) {
            return res.status(404).send("Portfolio data not found. Please fill out your dashboard first!");
        }

        res.render("templates/templateA", { portfolio });
    } catch (err) {
        console.error("Template A Preview Error:", err);
        res.status(500).send("Server Error loading Template A");
    }
};

// ===============================
// Direct Preview: Template B (Logged-in User - Showcase Only)
// ===============================
exports.renderTemplateB = async (req, res) => {
    try {
        const userId = getUserId(req);
        if (!userId) return res.redirect("/login");

        const portfolio = await Portfolio.findOne({ user: userId });
        if (!portfolio) {
            return res.status(404).send("Portfolio data not found. Please fill out your dashboard first!");
        }

        res.render("templates/templateB", {
            portfolio,
            saved: req.query.saved === "true"
        });
    } catch (err) {
        console.error("Template B Preview Error:", err);
        res.status(500).send("Server Error loading Template B");
    }
};

// ===============================
// Public Portfolio (By Username Route: /portfolio/:username)
// ===============================
exports.getPublicPortfolio = async (req, res) => {
    try {
        const username = decodeURIComponent(req.params.username);
        const user = await User.findOne({ name: username });

        if (!user) {
            return res.send("User Not Found");
        }

        const portfolio = await Portfolio.findOne({ user: user._id });

        if (!portfolio) {
            return res.send("Portfolio Not Found");
        }

        if (portfolio.selectedTheme === "templateA") {
            return res.render("templates/templateA", { portfolio });
        } else {
            return res.render("templates/templateB", {
                portfolio,
                saved: false
            });
        }
    } catch (err) {
        console.error("Public Portfolio Error:", err);
        res.send("Server Error");
    }
};

// ===============================
// Download Portfolio PDF (Always Clean White Template A)
// ===============================
exports.downloadPortfolioPDF = async (req, res) => {
    let browser;
    try {
        const userId = getUserId(req);
        if (!userId) return res.redirect("/login");

        const user = await User.findById(userId);
        if (!user) {
            return res.send("User Not Found");
        }

        const portfolio = await Portfolio.findOne({ user: userId });
        if (!portfolio) {
            return res.status(404).send("Portfolio data not found. Please fill out your dashboard first!");
        }

        const PORT = process.env.PORT || 3001;
        const baseUrl = `http://localhost:${PORT}`;

        // Render Template A HTML directly so PDF is always White Mode with full-frame images
        let html = await new Promise((resolve, reject) => {
            res.render("templates/templateA", { portfolio }, (err, renderedHtml) => {
                if (err) return reject(err);
                resolve(renderedHtml);
            });
        });

        // Convert relative /uploads/... or /images/... paths to full localhost URLs for Puppeteer
        html = html.replace(/src="\/(?!\/)/g, `src="${baseUrl}/`);

        // Launch installed Chrome on Windows (fallback to bundled Chromium on Linux/Render)
        try {
            browser = await puppeteer.launch({
                headless: true,
                channel: "chrome",
                args: ["--no-sandbox", "--disable-setuid-sandbox"]
            });
        } catch (launchErr) {
            browser = await puppeteer.launch({
                headless: true,
                args: ["--no-sandbox", "--disable-setuid-sandbox"]
            });
        }

        const page = await browser.newPage();
        await page.setViewport({ width: 1100, height: 1400, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: "networkidle0" });

        // Ensure all project screenshots and certificates are completely loaded before printing
        await page.evaluate(async () => {
            const images = Array.from(document.querySelectorAll("img"));
            await Promise.all(
                images.map((img) => {
                    if (img.complete) return Promise.resolve();
                    return new Promise((resolve) => {
                        img.addEventListener("load", resolve);
                        img.addEventListener("error", resolve);
                    });
                })
            );
        });

        await page.emulateMediaType("print");

        const pdf = await page.pdf({
            format: "A4",
            printBackground: true,
            margin: {
                top: "10mm",
                bottom: "10mm",
                left: "10mm",
                right: "10mm"
            }
        });

        await browser.close();

        const safeName = (portfolio.profile.fullName || user.name || "Portfolio").replace(/[^a-z0-9]/gi, "_");
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${safeName}_Portfolio.pdf"`);

        res.send(pdf);
    } catch (err) {
        if (browser) await browser.close();
        console.error("PDF Error:", err);
        res.status(500).send(err.message);
    }
};
