import { layout, route, type RouteConfig, index } from "@react-router/dev/routes";

export default [
	layout("routes/layout.tsx", [
		index("routes/home.tsx"),
		route("users", "routes/users.tsx"),
		route("users/:id", "routes/user.tsx"),
		route("apps", "routes/apps.tsx"),
		route("storage", "routes/storage.tsx"),
		route("usage", "routes/usage.tsx"),
		route("security", "routes/security.tsx"),
	]),
	route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
