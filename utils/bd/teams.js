// The three teams of Business Development. One person can work in several.
const TEAMS = { upwork: 'Upwork', fiverr: 'Fiverr', outreach: 'Outreach' };
const TEAM_KEYS = Object.keys(TEAMS);

// Whoever runs the department works in all of them. A BD without a choice is from before there were teams: Upwork.
const teamsOf = (user) => (user?.role !== 'bd' ? TEAM_KEYS : user.bdTeams?.length ? TEAM_KEYS.filter((t) => user.bdTeams.includes(t)) : ['upwork']);
const inTeam = (user, team) => teamsOf(user).includes(team);

// Proposals and leads from before there were teams have none, and came from Upwork.
const OF_UPWORK = { $in: ['upwork', null] };
const teamOf = (record) => record?.team || 'upwork';

module.exports = { OF_UPWORK, TEAMS, TEAM_KEYS, inTeam, teamOf, teamsOf };
