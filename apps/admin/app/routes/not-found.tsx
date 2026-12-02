import Button from "@mui/material/Button";
import Stack from "@mui/material/Stack";
import Typography from "@mui/material/Typography";

export default function NotFound() {
	return (
		<Stack spacing={2} sx={{ minHeight: "100dvh", alignItems: "center", justifyContent: "center", p: 3, textAlign: "center" }}>
			<Typography variant="h5">Page not found</Typography>
			<Button variant="contained" href="/">
				Admin console home
			</Button>
		</Stack>
	);
}
