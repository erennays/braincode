const icons = {
  split: "M3 4h18v16H3zM12 4v16",
  swap: "M3 8h17l-4-4M21 16H4l4 4",
  tag: "M3 3h9l9 9-9 9-9-9zM8 7a1 1 0 1 1 0 2 1 1 0 0 1 0-2",
  contrast: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 3v18m3-16v14m3-12v10",
  file: "M5 3h9l5 5v13H5zM14 3v6h5",
  files: "M8 3h9l4 4v11H8zM3 7v14h13",
  terminal: "M3 5h18v14H3zM6 9l3 3-3 3m6 0h5",
  clear: "m4 14 10-10 6 6-10 10H8zm4-4 6 6m-4 4h11",
  add: "M12 5v14M5 12h14",
  folder: "M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
  open: "M3 18V6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2M3 18l3-7h16l-3 9H4z",
  archive: "M3 4h18v5H3zM5 9v11h14V9m-9 5h4",
  chat: "M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 3v-3a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3Z",
  check: "M4 13l5 5L20 6",
  pin: "M8 3h8l-1 8 4 4H5l4-4zM12 15v6",
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20Z",
  host: "M3 4h18v13H3zM12 17v4m-5 0h10M7 8l2 2-2 2m5 0h4",
  refresh: "M20 10a8 8 0 1 0-.5 6M20 4v6h-6",
  link: "M6 18 18 6M7 6h11v11",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2",
  close: "M6 6l12 12M6 18 18 6",
  left: "M20 12H4l6-6m-6 6 6 6",
  right: "m9 6 6 6-6 6",
  down: "m6 9 6 6 6-6",
  sidebar: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM9 4v16",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0Zm-1.5 5L21 21",
  more: "M5 12h.2m6.7 0h.2m6.7 0h.2",
  edit: "m4 16 12-12 4 4L8 20H4zm10-10 4 4",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  enter: "M20 6v9H4m5-5-5 5 5 5",
  sliders: "M3 7h3m4 0h11M3 17h11m4 0h3M6 7a2 2 0 1 1 4 0 2 2 0 1 1-4 0m8 10a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
  branch: "M6 3v12m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12-6a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm0 0c0 6-9 3-10 7",
};

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d={icons[name]} strokeWidth={name === "more" ? 3.5 : 1.7} />
  </svg>;
}
