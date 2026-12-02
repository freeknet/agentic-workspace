import Box from "@mui/material/Box";
import ButtonBase from "@mui/material/ButtonBase";
import Popover from "@mui/material/Popover";
import Tab from "@mui/material/Tab";
import Tabs from "@mui/material/Tabs";
import { useState } from "react";

/** A small, built-in set: the emoji people actually put in email, by group. */
const GROUPS: { name: string; icon: string; emoji: string[] }[] = [
	{ name: "Smileys", icon: "😀", emoji: "😀 😃 😄 😁 😆 😅 😂 🤣 😊 🙂 😉 😍 🥰 😘 😎 🤓 🤔 🤨 😐 😑 😶 🙄 😏 😬 😌 😴 🥱 😮 😲 😳 🥺 😢 😭 😤 😡 🤯 🥳 🤩 😇 🤗 🤭 🫡 🙃 😷 🤒 🤧".split(" ") },
	{ name: "Gestures", icon: "👍", emoji: "👍 👎 👌 ✌️ 🤞 🤟 🤘 👏 🙌 👐 🤝 🙏 💪 👋 🤙 👉 👈 👆 👇 ☝️ ✋ 🫶 ✍️ 👀 🧠".split(" ") },
	{ name: "Symbols", icon: "❤️", emoji: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 ❣️ 💯 ✅ ☑️ ✔️ ❌ ❗ ❓ ⚠️ 🔥 ✨ ⭐ 🌟 💥 💡 📌 📎 🔗 🔒 🔑 ⏰ ⌛ 📅 📈 📉".split(" ") },
	{ name: "Things", icon: "🎉", emoji: "🎉 🎊 🎁 🎂 🍰 ☕ 🍕 🍺 🥂 🍾 🏆 🥇 🎯 🚀 ✈️ 🚗 🏠 💼 💻 📱 📧 📨 📝 📄 📁 📦 💰 💳 🛒 🎵 📷 🌈 ☀️ 🌧️ ❄️ 🌍".split(" ") },
];

/** Gmail's emoji button: a grid by group; picking one inserts it and closes. */
export function EmojiPicker({ anchor, onClose, onPick }: { anchor: HTMLElement | null; onClose: () => void; onPick: (emoji: string) => void }) {
	const [tab, setTab] = useState(0);
	return (
		<Popover
			open={!!anchor}
			anchorEl={anchor}
			onClose={onClose}
			anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
			slotProps={{ paper: { sx: { width: 320, maxWidth: "calc(100vw - 32px)" } } }}
		>
			<Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 40, borderBottom: 1, borderColor: "divider" }}>
				{GROUPS.map((g) => (
					<Tab key={g.name} label={g.icon} aria-label={g.name} sx={{ minHeight: 40, minWidth: 0, fontSize: 18 }} />
				))}
			</Tabs>
			<Box role="listbox" aria-label={GROUPS[tab].name} sx={{ display: "grid", gridTemplateColumns: "repeat(8, 1fr)", gap: 0.25, p: 1, maxHeight: 220, overflowY: "auto" }}>
				{GROUPS[tab].emoji.map((e) => (
					<ButtonBase
						key={e}
						role="option"
						aria-label={e}
						onClick={() => {
							onPick(e);
							onClose();
						}}
						sx={{ fontSize: 22, height: 36, borderRadius: 2, "&:hover, &.Mui-focusVisible": { bgcolor: "action.hover" } }}
					>
						{e}
					</ButtonBase>
				))}
			</Box>
		</Popover>
	);
}
