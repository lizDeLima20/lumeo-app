const isEnglish = () => document.documentElement.lang.toLowerCase().startsWith("en");

const setText = (selector, value) => {
  const node = document.querySelector(selector);
  if (node) node.textContent = value;
};

const setHtml = (selector, value) => {
  const node = document.querySelector(selector);
  if (node) node.innerHTML = value;
};

const setAttr = (selector, attribute, value) => {
  const node = document.querySelector(selector);
  if (node) node.setAttribute(attribute, value);
};

export function localizeHqsPage() {
  if (!isEnglish()) return false;

  // A versão dos EUA não exibe os depoimentos. A seção permanece intacta no HTML
  // para continuar disponível na página brasileira.
  document.querySelector(".sales-testimonials")?.remove();

  document.querySelectorAll('link[rel="preload"][data-en-href]').forEach((link) => { link.href = link.dataset.enHref; });
  const heroSource = document.querySelector(".hqs-art-hero__art source[data-en-srcset]");
  const heroImage = document.querySelector(".hqs-art-hero__art img[data-en-src]");
  if (heroSource) heroSource.srcset = heroSource.dataset.enSrcset;
  if (heroImage) heroImage.src = heroImage.dataset.enSrc;

  document.title = "Lumeo Comics — Organize and read on Android";
  setAttr('meta[name="description"]', "content", "Organize your own comics and manga in a visual library, then pick up where you left off on Android with Lumeo.");
  setAttr('meta[property="og:title"]', "content", "Lumeo Comics — your collection, organized on Android");
  setAttr('meta[property="og:description"]', "content", "A personal reader for organizing your own comics and manga and continuing your reading on Android.");

  setText(".sales-skip-link", "Skip to content");
  setText("#sales-title", "Once you read your comics on Lumeo, you won't want to go back.");
  setText(".hqs-art-hero__accessible-copy p:first-of-type", "Organize, browse, and read your collection with a much more immersive experience on Android.");
  setHtml(".hqs-art-hero__accessible-copy p:nth-of-type(2)", 'The hero artwork displays a promotional price of $19.99. Confirm the final price and currency at checkout.');
  setAttr(".hqs-art-hero__cta", "aria-label", "GET LUMEO NOW — view the Lumeo Comics offer");
  setText(".hqs-art-hero__cta span", "GET LUMEO NOW");

  setText(".hqs-bonus-premium__eyebrow", "BONUSES INCLUDED");
  setText("#hqs-bonus-title", "🎁 Lumeo goes beyond reading. See the bonuses included with your purchase!");
  setText(".hqs-bonus-premium__heading > p:last-child", "In addition to organizing and reading your own comics, you'll receive three collections to expand your reading and entertainment options.");
  setAttr("[data-hqs-bonus-track]", "aria-label", "Bonuses included with your purchase");

  const bonusCards = [...document.querySelectorAll("[data-hqs-bonus-card]")];
  const bonusCopy = [
    {
      unit: "AUDIOBOOKS",
      title: "200 audiobooks to enjoy whenever you want",
      copy: "When you can't stop to read, keep exploring stories with a collection of 200 audiobooks.",
      delivery: "Access provided via Google Drive link",
    },
    {
      unit: "PDF BOOKS",
      title: "1,500 digital books for discovering new stories",
      copy: "Explore classics and a variety of genres as you choose your next read.",
      delivery: "Collection provided via Google Drive link",
    },
    {
      amount: "COMIC",
      unit: "COLLECTION",
      title: "A large Monica's Gang comic collection",
      copy: "Rediscover memorable characters and adventures in a special comic collection made for exploring.",
      delivery: "Access provided via Google Drive link",
    },
  ];
  bonusCards.forEach((card, index) => {
    const copy = bonusCopy[index];
    if (!copy) return;
    if (copy.amount) setText(`.hqs-bonus-card:nth-of-type(${index + 1}) .hqs-bonus-card__amount strong`, copy.amount);
    setText(`.hqs-bonus-card:nth-of-type(${index + 1}) .hqs-bonus-card__amount span`, copy.unit);
    setText(`.hqs-bonus-card:nth-of-type(${index + 1}) h3`, copy.title);
    setText(`.hqs-bonus-card:nth-of-type(${index + 1}) .hqs-bonus-card__copy`, copy.copy);
    setText(`.hqs-bonus-card:nth-of-type(${index + 1}) .hqs-bonus-card__delivery span`, copy.delivery);
  });
  setText(".hqs-bonus-premium__closing strong", "Your comic reader plus three collections to expand your experience—all in one purchase.");
  setText(".hqs-bonus-premium__closing small", "Bonuses are delivered separately through Google Drive links. The Lumeo app does not include preinstalled files.");
  setText(".hqs-bonus-premium__cta", "GET LUMEO + BONUSES");

  setAttr(".hqs-proof-strip", "aria-label", "Product highlights");
  const proof = ["✓ Built for Android", "✓ Your personal collection", "✓ Your own files"];
  document.querySelectorAll(".hqs-proof-strip span").forEach((node, index) => { if (proof[index]) node.textContent = proof[index]; });

  setText(".hqs-how .sales-eyebrow", "SIMPLE FROM YOUR VERY FIRST COMIC");
  setText("#how-title", "Your comic collection, organized in 3 steps.");
  const steps = [
    ["Add your comics", "Choose compatible files on your device or connect an authorized Google Drive folder."],
    ["Organize your library", "Find titles, series, and volumes on a visual shelf built for browsing."],
    ["Enjoy your reading", "Open a comic and pick up from your saved page on Android."],
  ];
  document.querySelectorAll(".hqs-steps li").forEach((item, index) => {
    const copy = steps[index];
    if (!copy) return;
    const title = item.querySelector("h3");
    const paragraph = item.querySelector("p");
    if (title) title.textContent = copy[0];
    if (paragraph) paragraph.textContent = copy[1];
  });

  setText(".hqs-tutorials .sales-eyebrow", "SEE IT IN ACTION");
  setText("#tutorials-title", "See Lumeo in action.");
  setText(".hqs-tutorials .hqs-heading > p:last-child", "From importing to reading, explore the experience in two quick videos.");
  setAttr("[data-hqs-tutorials]", "aria-label", "Lumeo Comics demonstrations");
  const tutorials = [
    ["Add your comics with ease", "Demonstration of importing comics from Google Drive", "Details about the import steps shown in the video"],
    ["Explore the Lumeo interface", "Visual demonstration of the comic-reading interface", "Details about the interface shown in the video"],
  ];
  document.querySelectorAll(".hqs-tutorial-card").forEach((card, index) => {
    const copy = tutorials[index];
    if (!copy) return;
    const title = card.querySelector(".hqs-tutorial-card__title");
    const video = card.querySelector("video");
    const captions = card.querySelector("[data-tutorial-captions]");
    if (title) title.textContent = copy[0];
    video?.setAttribute("aria-label", copy[1]);
    captions?.setAttribute("aria-label", copy[2]);
    video?.childNodes.forEach((node) => {
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) node.textContent = " Your browser does not support HTML5 video. ";
    });
  });

  setText(".hqs-reading .sales-eyebrow", "READING EXPERIENCE");
  setText("#reading-title", "Your collection, organized so you can keep the story going.");
  setText(".hqs-reading__copy > p:last-child", "Browse your own files in a visual library and track your progress. Automatic speech-bubble enlargement is experimental and may not recognize every element on every page.");
  setAttr("[data-hqs-reader-demo]", "aria-label", "Visual demonstration of the comic reader");
  setText(".hqs-reading__note", "Visual demonstration. Features may vary by file and app version.");

  setHtml(".hqs-final-cta__eyebrow", '<span aria-hidden="true">●</span> START NOW');
  setText("#final-cta-title", "Your collection deserves a better experience.");
  setText(".hqs-final-cta__lead", "Organize your comics, read more comfortably, and keep a visual library on Android. Take the next step and start your Lumeo experience today.");
  setAttr(".hqs-final-cta__benefits", "aria-label", "Lumeo Comics benefits");
  const benefits = ["Visual library", "Reading on Android", "Your own files"];
  document.querySelectorAll(".hqs-final-cta__benefits li").forEach((node, index) => { if (benefits[index]) node.textContent = benefits[index]; });
  setText(".hqs-final-cta__price span", "LUMEO COMICS ACCESS");
  setHtml(".hqs-final-cta__button", 'GET LUMEO NOW <span aria-hidden="true">›</span>');
  setText(".hqs-final-cta__inner > small", "Payment terms will be shown at checkout before you confirm your purchase.");

  setHtml(".hqs-footer p", '© <span data-sales-year></span> Lumeo. Personal reader for Android.');
  setAttr(".sales-footer__links", "aria-label", "Legal links");
  const legalLinks = document.querySelectorAll(".sales-footer__links a");
  if (legalLinks[0]) legalLinks[0].textContent = "Privacy (Portuguese)";
  if (legalLinks[1]) legalLinks[1].textContent = "Terms (Portuguese)";
  setText("[data-sales-open-consent]", "Privacy preferences");
  setAttr("[data-sales-whatsapp]", "aria-label", "Ask a question on WhatsApp");
  setAttr("[data-sales-whatsapp]", "title", "Ask a question on WhatsApp");
  setText("[data-sales-whatsapp] span", "Ask a question");
  setText(".hqs-whatsapp-nudge__label", "Questions");
  setText(".sales-mobile-cta", "GET LUMEO");

  setText("#sales-consent-title", "Your privacy matters");
  setHtml(".sales-consent > div:first-child p", 'The Meta Pixel will load only if it is configured and you allow us to measure visits and purchase intent. <a href="privacidade.html" lang="pt-BR">Read the privacy policy in Portuguese</a>.');
  setText("[data-consent-reject]", "Continue without measurement");
  setText("[data-consent-accept]", "Allow measurement");

  return true;
}
