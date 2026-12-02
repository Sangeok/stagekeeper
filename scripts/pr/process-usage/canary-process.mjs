const alive = setInterval(() => {}, 60000);
process.once("disconnect", () => clearInterval(alive));
process.send({ pid: process.pid, cwd: process.cwd() });
