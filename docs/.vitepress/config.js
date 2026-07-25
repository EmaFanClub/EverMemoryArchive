import coreSidebar from "../core/typedoc-sidebar.json";

export default {
  lang: "en-US",
  title: "EverMemoryArchive",
  base: process.env.VITEPRESS_BASE ?? "/",
  description:
    "EverMemoryArchive is a platform for creating and managing memory-based agents.",
  themeConfig: {
    sidebar: [
      // overview
      {
        text: "Getting Started",
        items: [
          {
            text: "Introduction",
            link: "/",
          },
          {
            text: "Installation",
            link: "/installation",
          },
        ],
      },
      {
        text: "Project Governance",
        items: [
          {
            text: "Current Status",
            link: "/project/STATUS",
          },
          {
            text: "Document Index",
            link: "/project/INDEX",
          },
          {
            text: "Governance Rules",
            link: "/project/GOVERNANCE",
          },
        ],
      },
      {
        text: "Core References",
        items: [
          {
            text: "Guide",
            link: "/core",
          },
          ...coreSidebar,
        ],
      },
      {
        text: "API",
        items: [
          {
            text: "API Reference",
            link: "/api-reference/",
          },
        ],
      },
    ],
  },
  ignoreDeadLinks: [
    // ignore exact url "/playground"
    "/playground",
    // ignore all localhost links
    /^https?:\/\/localhost/,
    // ignore all links that include "/repl/"
    /\/repl\//,
  ],
};
