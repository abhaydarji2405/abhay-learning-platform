export const site = {
  name: "Learning Lab",
  shortName: "Learning Lab",
  tagline: "Learn anything, from your first line to expert level.",
  /** used for <title> on the home page */
  homeTitle: "Learning Lab: free interactive JavaScript, React, SQL & database courses",
  description:
    "Free interactive courses with plain-words explanations, runnable code, practice questions and spaced review. JavaScript, React with Redux, and databases (SQL, PostgreSQL, migrations, NoSQL), with SQL that runs in your browser.",
  keywords: [
    "learn JavaScript",
    "learn React",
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
