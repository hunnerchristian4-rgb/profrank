import {
  searchSchools, searchProfessors, rankProfessors, compareProfessors,
  professorCourses, ATTRIBUTION, TOS_NOTE,
} from "./rmp.js";

export const TOOL_DEFINITIONS = [
  {
    name: "search_schools",
    description: `Search any college/university worldwide on RateMyProfessors by name. Returns legacyId needed by other tools. ${TOS_NOTE}`,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "School name, e.g. 'University of Pittsburgh'" },
        limit: { type: "integer", default: 10 },
      },
      required: ["query"],
    },
  },
  {
    name: "search_professors",
    description: "Search professors by name, optionally within one school (schoolLegacyId from search_schools). Includes PittRank weighted score.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        schoolLegacyId: { type: "integer" },
        limit: { type: "integer", default: 20 },
      },
      required: ["query"],
    },
  },
  {
    name: "rank_professors",
    description:
      "Rank professors at one school by weighted score (Bayesian shrinkage, prior 3.7/n=10), optionally filtered to a course code (e.g. 'CS 0445') or department. Fetches every professor at the school via cursor pagination (not just the first 100), so department rankings are complete. On-demand, cached, min 3 ratings by default.",
    inputSchema: {
      type: "object",
      properties: {
        schoolLegacyId: { type: "integer" },
        course: { type: "string", description: "Course code as tagged on RMP, e.g. 'ECON101'" },
        department: { type: "string" },
        limit: { type: "integer", default: 25 },
        minRatings: { type: "integer", default: 3 },
        maxPool: { type: "integer", description: "Safety cap on professors fetched (default 20000, above any real school)" },
      },
      required: ["schoolLegacyId"],
    },
  },
  {
    name: "compare_professors",
    description: "Compare up to 10 named professors side by side by weighted score, difficulty, would-take-again.",
    inputSchema: {
      type: "object",
      properties: {
        names: { type: "array", items: { type: "string" } },
        schoolLegacyId: { type: "integer" },
      },
      required: ["names"],
    },
  },
  {
    name: "professor_courses",
    description: "List course codes a professor has ratings for (legacyId from search_professors).",
    inputSchema: {
      type: "object",
      properties: { legacyId: { type: "integer" } },
      required: ["legacyId"],
    },
  },
];

export const TOOL_NAMES = TOOL_DEFINITIONS.map((t) => t.name);

export async function callTool(name, args = {}, deps = {}) {
  switch (name) {
    case "search_schools":
      return searchSchools(args.query, { limit: args.limit }, deps);
    case "search_professors":
      return searchProfessors(args.query, args, deps);
    case "rank_professors":
      return rankProfessors(args, deps);
    case "compare_professors":
      return compareProfessors(args.names || [], args, deps);
    case "professor_courses":
      return { courses: await professorCourses(args.legacyId, deps), attribution: ATTRIBUTION };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}
