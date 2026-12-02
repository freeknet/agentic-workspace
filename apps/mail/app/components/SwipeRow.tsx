import Box from "@mui/material/Box";
import { type ReactNode, useRef, useState } from "react";
import { haptic } from "@agentic/shell/device";

/** How far (share of the row's width) a swipe must go to count. */
const THRESHOLD = 0.35;

export interface SwipeAction {
	label: string;
	icon: ReactNode;
	/** Strip colour once the swipe has gone far enough. */
	color: string;
	/** Return (or resolve to) false when it didn't happen (a confirmation was declined): the row comes back. */
	run: () => unknown;
	/** The row leaves the list (archive, delete); otherwise it springs back (read, snooze). */
	removes?: boolean;
}

/**
 * Gmail's swipe: on a touch screen, drag a row sideways to act on it. Each
 * direction has its own action (Settings > Swipe actions); the row follows
 * the finger over a strip naming it, and springs back if let go early.
 * Mouse and pen are left alone, and vertical scrolling wins when the drag
 * starts up or down.
 */
export function SwipeRow({ children, right, left, disabled }: { children: ReactNode; right?: SwipeAction | null; left?: SwipeAction | null; disabled?: boolean }) {
	const [dx, setDx] = useState(0);
	const [dragging, setDragging] = useState(false);
	const start = useRef<{ x: number; y: number; width: number; axis: "x" | "y" | null } | null>(null);
	const swallowClick = useRef(false);
	const wasPast = useRef(false);
	const off = disabled || (!right && !left);
	const actionFor = (d: number) => (d > 0 ? right : d < 0 ? left : null) ?? null;

	const end = () => {
		const s = start.current;
		start.current = null;
		wasPast.current = false;
		setDragging(false);
		if (!s || s.axis !== "x") return;
		const action = actionFor(dx);
		if (action && Math.abs(dx) > s.width * THRESHOLD) {
			if (action.removes) {
				// Slide the rest of the way out, then act (the list collapses the row).
				setDx(dx > 0 ? s.width : -s.width);
				setTimeout(async () => {
					// Declined (e.g. "Delete?" answered No): bring the row back.
					if ((await action.run()) === false) setDx(0);
				}, 160);
			} else {
				setDx(0);
				action.run();
			}
		} else {
			setDx(0);
		}
	};

	const action = actionFor(dx);
	const past = start.current ? Math.abs(dx) > start.current.width * THRESHOLD : false;
	return (
		<Box
			sx={{ position: "relative", overflow: "hidden", touchAction: "pan-y" }}
			onPointerDown={(e) => {
				if (off || e.pointerType !== "touch") return;
				start.current = { x: e.clientX, y: e.clientY, width: e.currentTarget.offsetWidth, axis: null };
			}}
			onPointerMove={(e) => {
				const s = start.current;
				if (!s) return;
				const mx = e.clientX - s.x;
				const my = e.clientY - s.y;
				if (!s.axis) {
					if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
					s.axis = Math.abs(mx) > Math.abs(my) ? "x" : "y";
					if (s.axis === "x") {
						setDragging(true);
						swallowClick.current = true;
						e.currentTarget.setPointerCapture(e.pointerId);
					}
				}
				// A direction with no action only gives a little.
				if (s.axis === "x") {
				setDx(actionFor(mx) ? mx : Math.sign(mx) * Math.min(Math.abs(mx), 24));
				// A tick when the swipe goes far enough to count (and when it's pulled back).
				const nowPast = !!actionFor(mx) && Math.abs(mx) > s.width * THRESHOLD;
				if (nowPast !== wasPast.current) {
					wasPast.current = nowPast;
					haptic("tick");
				}
			}
			}}
			onPointerUp={end}
			onPointerCancel={end}
			// A swipe isn't a tap: don't open the message when the finger lifts.
			onClickCapture={(e) => {
				if (swallowClick.current) {
					swallowClick.current = false;
					e.stopPropagation();
					e.preventDefault();
				}
			}}
		>
			{dx !== 0 && action && (
				<Box
					aria-hidden
					sx={{
						position: "absolute",
						inset: 0,
						display: "flex",
						alignItems: "center",
						justifyContent: dx > 0 ? "flex-start" : "flex-end",
						gap: 1,
						px: 3,
						bgcolor: past ? action.color : "action.selected",
						color: past ? "#fff" : "text.secondary",
						transition: "background-color .15s",
						fontWeight: 500,
						fontSize: 14,
					}}
				>
					{action.icon}
					{action.label}
				</Box>
			)}
			<Box
				sx={{
					position: "relative",
					bgcolor: "background.paper",
					transform: `translateX(${dx}px)`,
					transition: dragging ? "none" : "transform .18s ease",
				}}
			>
				{children}
			</Box>
		</Box>
	);
}
