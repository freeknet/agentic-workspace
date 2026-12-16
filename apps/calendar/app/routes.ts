import { index, layout, route, type RouteConfig } from "@react-router/dev/routes";

export default [
	layout("routes/layout.tsx", [
		index("routes/calendar.tsx", { id: "home" }),
		route(":view/:date", "routes/calendar.tsx", { id: "view" }),
		route("search", "routes/search.tsx"),
		route("tasks", "routes/tasks.tsx", { id: "tasks" }),
		route("tasks/:listId", "routes/tasks.tsx", { id: "task-list" }),
	]),
	route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
