localStorage.setItem("theme", "</script>");
document.body.insertAdjacentHTML("beforeend", `<p>Theme: ${localStorage.getItem("theme").length}</p>`);
