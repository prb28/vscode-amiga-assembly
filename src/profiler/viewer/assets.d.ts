declare module '*.md' {
	const content: string;
	export default content;
}
declare module '*.vert' {
	const content: string;
	export default content;
}
declare module '*.frag' {
	const content: string;
	export default content;
}
declare module '*.svg' {
	const content: string;
	export = content;
}
declare module '*.module.css' {
	const classes: { [name: string]: string };
	export default classes;
}
