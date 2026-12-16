import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import FormControlLabel from "@mui/material/FormControlLabel";
import Radio from "@mui/material/Radio";
import RadioGroup from "@mui/material/RadioGroup";
import { ToastCard, ToastStack } from "@agentic/shell/Toast";
import { useState } from "react";
import { create } from "zustand";
import type { Occ } from "./occurrences";

/** What the event dialog starts from: a new event's defaults, or an occurrence to edit. */
export type Draft = { kind: "new"; start: number; end: number; allDay: boolean; title?: string } | { kind: "edit"; occ: Occ };

export type Scope = "this" | "following" | "all";

type Toast = { key: number; message: string; variant?: "success" | "error" | "info"; undo?: () => void | Promise<void> };

type ScopeAsk = { verb: "edit" | "delete"; resolve: (s: Scope | null) => void };

interface Ui {
	draft: Draft | null;
	openDraft: (d: Draft | null) => void;
	/** The event card opened by clicking an occurrence. */
	peek: { occ: Occ; anchor: HTMLElement } | null;
	setPeek: (p: Ui["peek"]) => void;
	toast: Toast | null;
	showToast: (t: Omit<Toast, "key">) => void;
	clearToast: (key: number) => void;
	scopeAsk: ScopeAsk | null;
}

let seq = 0;

export const useUi = create<Ui>()((set) => ({
	draft: null,
	openDraft: (draft) => set({ draft, peek: null }),
	peek: null,
	setPeek: (peek) => set({ peek }),
	toast: null,
	showToast: (t) => set({ toast: { ...t, key: ++seq } }),
	clearToast: (key) => set((s) => (s.toast?.key === key ? { toast: null } : {})),
	scopeAsk: null,
}));

export const toast = (message: string, extra: Omit<Toast, "key" | "message"> = {}) => useUi.getState().showToast({ message, ...extra });

export function toastError(e: unknown) {
	toast(e instanceof Error ? e.message : "Something went wrong", { variant: "error" });
}

/** For a repeating event: ask which occurrences a change applies to. */
export function chooseScope(verb: "edit" | "delete"): Promise<Scope | null> {
	return new Promise((resolve) => {
		useUi.getState().scopeAsk?.resolve(null);
		useUi.setState({ scopeAsk: { verb, resolve } });
	});
}

function ScopeDialog({ ask }: { ask: ScopeAsk }) {
	const [value, setValue] = useState<Scope>("this");
	const done = (s: Scope | null) => {
		useUi.setState({ scopeAsk: null });
		ask.resolve(s);
	};
	return (
		<Dialog open onClose={() => done(null)} maxWidth="xs" fullWidth aria-labelledby="scope-title">
			<DialogTitle id="scope-title">{ask.verb === "delete" ? "Delete recurring event" : "Edit recurring event"}</DialogTitle>
			<DialogContent sx={{ pb: 0 }}>
				<RadioGroup value={value} onChange={(e) => setValue(e.target.value as Scope)}>
					<FormControlLabel value="this" control={<Radio />} label="This event" />
					<FormControlLabel value="following" control={<Radio />} label="This and following events" />
					<FormControlLabel value="all" control={<Radio />} label="All events" />
				</RadioGroup>
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={() => done(null)}>Cancel</Button>
				<Button variant="contained" autoFocus onClick={() => done(value)}>
					OK
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/** Toasts and the "which events?" question; mounted once in the layout. */
export function UiHost() {
	const t = useUi((s) => s.toast);
	const ask = useUi((s) => s.scopeAsk);
	const clear = useUi((s) => s.clearToast);
	return (
		<>
			{ask && <ScopeDialog ask={ask} />}
			{t && (
				<ToastStack>
					<ToastCard
						key={t.key}
						message={t.message}
						variant={t.variant ?? (t.undo ? "info" : "success")}
						timeout={t.undo ? 8000 : 5000}
						actions={t.undo ? [{ label: "Undo", onClick: () => void t.undo?.() }] : undefined}
						onClose={() => clear(t.key)}
					/>
				</ToastStack>
			)}
		</>
	);
}
