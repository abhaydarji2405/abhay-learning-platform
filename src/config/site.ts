export const site = {
  name: "Learning Lab",
  shortName: "Learning Lab",
  tagline: "Learn anything, from your first line to expert level.",
  /** used for <title> on the home page */
  homeTitle: "Learning Lab: free JavaScript, TypeScript, React & SQL courses",
  description:
    "Free JavaScript, TypeScript, React and SQL courses in plain words: code that runs in your browser, practice questions and spaced review, from beginner to expert.",
  keywords: [
    "learn JavaScript",
    "learn React",
    "learn TypeScript",
    "TypeScript course",
    "TypeScript for React developers",
    "JavaScript to TypeScript migration",
    "TypeScript playground",
    "Redux tutorial",
    "React hooks",
    "frontend architecture",
    "micro-frontends",
    "JavaScript course",
    "free coding course",
    "online code playground",
    "JavaScript promises",
    "learn to code",
    "learn SQL",
    "PostgreSQL tutorial",
    "database design",
    "database migrations",
    "SQL playground",
    "NoSQL",
    "MongoDB",
    "Redis",
  ],
  url: "https://learning.abhaydarji.com",
  locale: "en_US",
  author: {
    name: "Abhay Darji",
    url: "https://www.abhaydarji.com",
    jobTitle: "Senior Frontend Engineer",
  },
  /** the main site this one belongs to */
  mainSite: "https://www.abhaydarji.com",
  /** Google Tag Manager container. GA4 is set up inside it. NEXT_PUBLIC_GTM_ID overrides; set it to "off" to disable. */
  gtmId: process.env.NEXT_PUBLIC_GTM_ID ?? "GTM-MKK8WG9D",
};

export const absoluteUrl = (path = "/") => new URL(path, site.url).toString();
