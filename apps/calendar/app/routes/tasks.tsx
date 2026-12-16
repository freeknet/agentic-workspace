import AddIcon from "@mui/icons-material/Add";
import AddTaskIcon from "@mui/icons-material/AddTask";
import CheckCircleIcon from "@mui/icons-material/CheckCircle";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import EventIcon from "@mui/icons-material/EventOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import NotesIcon from "@mui/icons-material/Notes";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import StarIcon from "@mui/icons-material/Star";
import StarBorderIcon from "@mui/icons-material/StarBorder";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import ButtonBase from "@mui/material/ButtonBase";
import Chip from "@mui/material/Chip";
import Collapse from "@mui/material/Collapse";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import InputBase from "@mui/material/InputBase";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Menu from "@mui/material/Menu";
import MenuItem from "@mui/material/MenuItem";
import Stack from "@mui/material/Stack";
import TextField from "@mui/material/TextField";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import { EmptyState } from "@agentic/shell/View";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { addDays, dayKey, daysBetween, isDayKey, parseDayKey, startOfDay } from "shared/dates";
import { MAX_NAME, MAX_TEXT, MAX_TITLE } from "shared/types";
import { deleteTask, refreshTasks, toggleTask, updateTask } from "~/lib/actions";
import { api, type Task, type TaskList } from "~/lib/api";
import { confirmDialog } from "~/lib/confirm";
import { useMounted } from "~/lib/mounted";
import { usePrefs } from "~/lib/prefs";
import { toast, toastError } from "~/lib/ui";

/** "Today", "Tomorrow", "Mon, Jan 5", in red when overdue. */
function DueChip({ due, done }: { due: string; done: boolean }) {
	const d = parseDayKey(due);
	const diff = daysBetween(startOfDay(new Date()), d);
	const label = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff === -1 ? "Yesterday" : d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
	const overdue = diff < 0 && !done;
	return <Chip size="small" variant="outlined" icon={<EventIcon />} label={label} color={overdue ? "error" : "default"} sx={{ height: 24, mt: 0.5 }} />;
}

function TaskRow({ task, onOpen, draggable, onDragStart, onDrop }: { task: Task; onOpen: () => void; draggable?: boolean; onDragStart?: () => void; onDrop?: () => void }) {
	const qc = useQueryClient();
	const done = task.completed_at !== null;
	const [over, setOver] = useState(false);
	return (
		<Stack
			direction="row"
			spacing={0.5}
			draggable={draggable}
			onDragStart={(e) => {
				e.dataTransfer.effectAllowed = "move";
				onDragStart?.();
			}}
			onDragOver={(e) => {
				if (!onDrop) return;
				e.preventDefault();
				setOver(true);
			}}
			onDragLeave={() => setOver(false)}
			onDrop={(e) => {
				e.preventDefault();
				setOver(false);
				onDrop?.();
			}}
			sx={{ alignItems: "flex-start", px: 1, py: 0.75, borderRadius: 2, borderTop: 2, borderColor: over ? "primary.main" : "transparent", "&:hover": { bgcolor: "action.hover" }, "&:hover .drag": { opacity: 0.6 } }}
		>
			{draggable && <DragIndicatorIcon className="drag" fontSize="small" sx={{ opacity: 0, mt: 0.75, cursor: "grab", color: "text.secondary" }} />}
			<Tooltip title={done ? "Mark not done" : "Mark complete"}>
				<IconButton size="small" aria-label={done ? `Mark "${task.title}" not done` : `Complete "${task.title}"`} onClick={() => void toggleTask(qc, task)} sx={{ color: done ? "primary.main" : "text.secondary", "&:hover svg.open": { display: "none" }, "&:hover svg.check": { display: "block" } }}>
					{done ? (
						<CheckCircleIcon fontSize="small" />
					) : (
						<>
							<RadioButtonUncheckedIcon className="open" fontSize="small" />
							<CheckCircleIcon className="check" fontSize="small" sx={{ display: "none", opacity: 0.6 }} />
						</>
					)}
				</IconButton>
			</Tooltip>
			<ButtonBase onClick={onOpen} sx={{ flex: 1, minWidth: 0, flexDirection: "column", alignItems: "flex-start", textAlign: "left", borderRadius: 1, py: 0.5 }}>
				<Typography variant="body2" sx={{ textDecoration: done ? "line-through" : undefined, color: done ? "text.secondary" : "text.primary", wordBreak: "break-word" }}>
					{task.title}
				</Typography>
				{task.notes && (
					<Typography variant="caption" color="text.secondary" sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "pre-wrap" }}>
						{task.notes}
					</Typography>
				)}
				{task.due && <DueChip due={task.due} done={done} />}
			</ButtonBase>
			{!done && (
				<Tooltip title={task.starred ? "Unstar" : "Star"}>
					<IconButton size="small" aria-label={task.starred ? "Unstar" : "Star"} onClick={() => void updateTask(qc, task, { starred: !task.starred })} sx={{ color: task.starred ? "#f4b400" : "text.secondary" }}>
						{task.starred ? <StarIcon fontSize="small" /> : <StarBorderIcon fontSize="small" />}
					</IconButton>
				</Tooltip>
			)}
			{done && (
				<Tooltip title="Delete">
					<IconButton size="small" aria-label="Delete task" onClick={() => void deleteTask(qc, task)}>
						<DeleteOutlineIcon fontSize="small" />
					</IconButton>
				</Tooltip>
			)}
		</Stack>
	);
}

function NewTask({ list }: { list: TaskList }) {
	const qc = useQueryClient();
	const [open, setOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [due, setDue] = useState("");
	const add = async () => {
		if (!title.trim()) return;
		try {
			await api.createTask({ list_id: list.id, title: title.trim(), due: isDayKey(due) ? due : null });
			setTitle("");
			await refreshTasks(qc);
		} catch (e) {
			toastError(e);
		}
	};
	if (!open)
		return (
			<Button startIcon={<AddTaskIcon />} onClick={() => setOpen(true)} sx={{ justifyContent: "flex-start", borderRadius: 5, px: 2, mb: 1 }}>
				Add a task
			</Button>
		);
	return (
		<Stack spacing={1} sx={{ px: 1.5, pb: 1.5, mb: 1, borderBottom: 1, borderColor: "divider" }}>
			<InputBase
				autoFocus
				placeholder="Title"
				value={title}
				onChange={(e) => setTitle(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && !e.nativeEvent.isComposing) void add();
					if (e.key === "Escape") setOpen(false);
				}}
				inputProps={{ maxLength: MAX_TITLE, "aria-label": "New task title" }}
				sx={{ fontSize: 15 }}
			/>
			<Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
				{[
					["Today", dayKey(new Date())],
					["Tomorrow", dayKey(addDays(new Date(), 1))],
				].map(([label, key]) => (
					<Chip
						key={label}
						size="small"
						label={label}
						variant={due === key ? "filled" : "outlined"}
						color={due === key ? "primary" : "default"}
						// Keep the cursor in the title, so Enter still adds the task.
						onMouseDown={(e) => e.preventDefault()}
						onClick={() => setDue(due === key ? "" : key)}
					/>
				))}
				<TextField size="small" type="date" value={due} onChange={(e) => setDue(e.target.value)} slotProps={{ htmlInput: { "aria-label": "Due date" } }} sx={{ "& input": { py: 0.5, fontSize: 13 } }} />
				<Box sx={{ flex: 1 }} />
				<Button size="small" onClick={() => setOpen(false)}>
					Done
				</Button>
				<Button size="small" variant="contained" disabled={!title.trim()} onClick={() => void add()}>
					Add
				</Button>
			</Stack>
		</Stack>
	);
}

function TaskDialog({ task, lists, onClose }: { task: Task; lists: TaskList[]; onClose: () => void }) {
	const qc = useQueryClient();
	const [title, setTitle] = useState(task.title);
	const [notes, setNotes] = useState(task.notes);
	const [due, setDue] = useState(task.due ?? "");
	const [listId, setListId] = useState(task.list_id);
	const save = async () => {
		if (!title.trim()) return;
		await updateTask(qc, task, { title: title.trim(), notes, due: isDayKey(due) ? due : null, list_id: listId });
		onClose();
	};
	return (
		<Dialog open onClose={onClose} fullWidth maxWidth="sm">
			<DialogTitle sx={{ pb: 0 }}>Edit task</DialogTitle>
			<DialogContent>
				<Stack spacing={2.5} sx={{ pt: 1.5 }}>
					<TextField autoFocus fullWidth label="Title" value={title} onChange={(e) => setTitle(e.target.value)} error={!title.trim()} slotProps={{ htmlInput: { maxLength: MAX_TITLE } }} />
					<TextField
						fullWidth
						multiline
						minRows={3}
						label="Details"
						value={notes}
						onChange={(e) => setNotes(e.target.value)}
						slotProps={{ htmlInput: { maxLength: MAX_TEXT }, input: { startAdornment: <NotesIcon fontSize="small" sx={{ mr: 1, color: "text.secondary", alignSelf: "flex-start", mt: 0.25 }} /> } }}
					/>
					<Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
						<TextField label="Due date" type="date" value={due} onChange={(e) => setDue(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ flex: 1 }} />
						<TextField select label="List" value={listId} onChange={(e) => setListId(e.target.value)} sx={{ flex: 1 }}>
							{lists.map((l) => (
								<MenuItem key={l.id} value={l.id}>
									{l.name}
								</MenuItem>
							))}
						</TextField>
					</Stack>
				</Stack>
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button
					color="error"
					startIcon={<DeleteOutlineIcon />}
					onClick={() => {
						onClose();
						void deleteTask(qc, task);
					}}
					sx={{ mr: "auto" }}
				>
					Delete
				</Button>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={!title.trim()} onClick={() => void save()}>
					Save
				</Button>
			</DialogActions>
		</Dialog>
	);
}

function NameDialog({ title, initial, onClose, onSave }: { title: string; initial: string; onClose: () => void; onSave: (name: string) => Promise<void> }) {
	const [name, setName] = useState(initial);
	const [busy, setBusy] = useState(false);
	const save = () => {
		if (busy || !name.trim()) return;
		setBusy(true);
		onSave(name.trim()).then(onClose, (e) => {
			setBusy(false);
			toastError(e);
		});
	};
	return (
		<Dialog open onClose={onClose} maxWidth="xs" fullWidth>
			<DialogTitle>{title}</DialogTitle>
			<DialogContent>
				<TextField autoFocus fullWidth label="Name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && save()} slotProps={{ htmlInput: { maxLength: MAX_NAME } }} sx={{ mt: 1 }} />
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={onClose}>Cancel</Button>
				<Button variant="contained" disabled={!name.trim()} onClick={save}>
					Save
				</Button>
			</DialogActions>
		</Dialog>
	);
}

/** One list: add box, open tasks (drag to reorder), and a collapsible Completed section. */
function ListColumn({ list, lists, tasks, wide }: { list: TaskList; lists: TaskList[]; tasks: Task[]; wide?: boolean }) {
	const qc = useQueryClient();
	const navigate = useNavigate();
	const confirmDelete = usePrefs((p) => p.confirmDelete);
	const [editing, setEditing] = useState<Task | null>(null);
	const [menu, setMenu] = useState<HTMLElement | null>(null);
	const [rename, setRename] = useState(false);
	const [showDone, setShowDone] = useState(false);
	const [dragged, setDragged] = useState<Task | null>(null);
	const open = tasks.filter((t) => t.completed_at === null);
	const done = tasks.filter((t) => t.completed_at !== null);

	/** Drop `dragged` above `target`: a position between target and the one before it. */
	const dropOn = (target: Task | null) => {
		const t = dragged;
		setDragged(null);
		if (!t || t.id === target?.id) return;
		const rest = open.filter((x) => x.id !== t.id);
		const i = target ? rest.findIndex((x) => x.id === target.id) : rest.length;
		const before = rest[i - 1]?.position;
		const after = rest[i]?.position;
		const position = before === undefined ? (after ?? 0) - 1 : after === undefined ? before + 1 : (before + after) / 2;
		void updateTask(qc, t, { position });
	};

	return (
		<Box sx={{ width: wide ? "100%" : 360, maxWidth: wide ? 720 : undefined, mx: wide ? "auto" : undefined, flexShrink: 0, display: "flex", flexDirection: "column", bgcolor: "background.paper", borderRadius: 4, border: wide ? 0 : 1, borderColor: "divider", minHeight: 0, maxHeight: "100%" }}>
			<Stack direction="row" sx={{ alignItems: "center", pl: 2.5, pr: 1, pt: 1.5, pb: 1 }}>
				<Typography component="h2" variant="h6" noWrap sx={{ flex: 1, fontWeight: 400 }}>
					{list.name}
				</Typography>
				<IconButton aria-label={`Options for ${list.name}`} onClick={(e) => setMenu(e.currentTarget)}>
					<MoreVertIcon />
				</IconButton>
			</Stack>
			<Box sx={{ px: 1, pb: 1, overflowY: "auto", flex: 1, minHeight: 0 }}>
				<NewTask list={list} />
				{open.length === 0 && done.length === 0 && (
					<Box sx={{ py: 4 }}>
						<EmptyState icon={<AddTaskIcon />} title="No tasks yet" body="Add your to-dos and keep track of them here. Tasks with a due date show up on your calendar." />
					</Box>
				)}
				{open.length === 0 && done.length > 0 && (
					<Typography variant="body2" color="text.secondary" sx={{ px: 2, py: 2, textAlign: "center" }}>
						All tasks complete. Nice work!
					</Typography>
				)}
				{open.map((t) => (
					<TaskRow key={t.id} task={t} onOpen={() => setEditing(t)} draggable onDragStart={() => setDragged(t)} onDrop={dragged ? () => dropOn(t) : undefined} />
				))}
				{dragged && (
					<Box
						onDragOver={(e) => e.preventDefault()}
						onDrop={(e) => {
							e.preventDefault();
							dropOn(null);
						}}
						sx={{ height: 24 }}
					/>
				)}
				{done.length > 0 && (
					<>
						<Button onClick={() => setShowDone((s) => !s)} endIcon={<ExpandMoreIcon sx={{ transform: showDone ? "rotate(180deg)" : undefined, transition: "transform .2s" }} />} sx={{ mt: 1, color: "text.secondary", borderRadius: 5, px: 2 }}>
							Completed ({done.length})
						</Button>
						<Collapse in={showDone}>
							{done.map((t) => (
								<TaskRow key={t.id} task={t} onOpen={() => setEditing(t)} />
							))}
						</Collapse>
					</>
				)}
			</Box>
			{editing && <TaskDialog task={editing} lists={lists} onClose={() => setEditing(null)} />}
			{rename && <NameDialog title="Rename list" initial={list.name} onClose={() => setRename(false)} onSave={async (name) => {
				await api.renameList(list.id, name);
				await qc.invalidateQueries({ queryKey: ["lists"] });
			}} />}
			<Menu open={!!menu} anchorEl={menu} onClose={() => setMenu(null)} slotProps={{ list: { dense: true } }}>
				<MenuItem
					onClick={() => {
						setMenu(null);
						setRename(true);
					}}
				>
					<ListItemIcon>
						<EditOutlinedIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Rename list</ListItemText>
				</MenuItem>
				<MenuItem
					disabled={!done.length}
					onClick={async () => {
						setMenu(null);
						try {
							const r = await api.clearCompleted(list.id);
							await refreshTasks(qc);
							toast(`Deleted ${r.deleted} completed task${r.deleted === 1 ? "" : "s"}`);
						} catch (e) {
							toastError(e);
						}
					}}
				>
					<ListItemIcon>
						<CheckCircleIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Delete all completed tasks</ListItemText>
				</MenuItem>
				<MenuItem
					disabled={lists.length <= 1}
					sx={{ color: "error.main" }}
					onClick={async () => {
						setMenu(null);
						if (confirmDelete && tasks.length) {
							const ok = await confirmDialog({ title: `Delete "${list.name}"?`, body: `Its ${tasks.length} task${tasks.length === 1 ? "" : "s"} will be deleted too. This can't be undone.`, confirmLabel: "Delete", destructive: true });
							if (!ok) return;
						}
						try {
							await api.deleteList(list.id);
							await qc.invalidateQueries({ queryKey: ["lists"] });
							await refreshTasks(qc);
							toast(`Deleted "${list.name}"`);
							navigate("/tasks");
						} catch (e) {
							toastError(e);
						}
					}}
				>
					<ListItemIcon sx={{ color: "error.main" }}>
						<DeleteOutlineIcon fontSize="small" />
					</ListItemIcon>
					<ListItemText>Delete list</ListItemText>
				</MenuItem>
			</Menu>
		</Box>
	);
}

/** /tasks: every list side by side. /tasks/:listId: one list. */
export default function TasksRoute() {
	const { listId } = useParams();
	const qc = useQueryClient();
	const lists = useQuery({ queryKey: ["lists"], queryFn: api.lists });
	const tasks = useQuery({ queryKey: ["tasks", "all"], queryFn: () => api.tasks() });
	const [newList, setNewList] = useState(false);
	const navigate = useNavigate();
	const mounted = useMounted();
	if (!mounted || !lists.data || !tasks.data) return <Box sx={{ flex: 1 }} />;
	const one = listId ? lists.data.find((l) => l.id === listId) : null;
	if (listId && !one) return <Navigate to="/tasks" replace />;
	const shown = one ? [one] : lists.data;
	return (
		<Box sx={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", bgcolor: one ? "background.paper" : undefined, borderRadius: { md: 4 }, overflow: "hidden" }}>
			<Stack direction="row" spacing={1} sx={{ alignItems: "center", px: { xs: 1, sm: 2 }, py: 1, minHeight: 64, flexShrink: 0 }}>
				<Typography component="h1" sx={{ fontSize: 22, flex: 1, px: 1 }}>
					Tasks
				</Typography>
				<Button startIcon={<AddIcon />} onClick={() => setNewList(true)} sx={{ borderRadius: 5 }}>
					New list
				</Button>
			</Stack>
			<Box sx={{ flex: 1, minHeight: 0, display: "flex", gap: 2, px: { xs: 1, sm: 2 }, pb: 2, overflowX: one ? undefined : "auto", alignItems: "stretch" }}>
				{shown.map((l) => (
					<ListColumn key={l.id} list={l} lists={lists.data} tasks={tasks.data.filter((t) => t.list_id === l.id)} wide={!!one || lists.data.length === 1} />
				))}
			</Box>
			{newList && (
				<NameDialog
					title="New list"
					initial=""
					onClose={() => setNewList(false)}
					onSave={async (name) => {
						const l = await api.createList(name);
						await qc.invalidateQueries({ queryKey: ["lists"] });
						navigate(`/tasks/${l.id}`);
					}}
				/>
			)}
		</Box>
	);
}
