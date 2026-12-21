// A team's link uses its name ("brain-builders") instead of its long id.
// Old links with the id (or a team id from the old site) keep working.
export const teamSlug = (name) =>
  String(name || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "team";

// The ?team= value for a link: the name, unless another team in the list has the same name.
export const teamRef = (team, teams = []) => {
  const s = teamSlug(team.name);
  return teams.some((t) => t.id !== team.id && teamSlug(t.name) === s) ? team.id : s;
};
