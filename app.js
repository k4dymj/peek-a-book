"use strict";
import("./server.mjs").then(({ start }) => start()).catch((error) => {
  console.error("Peek-a-Book refused to start:", error.message);
  process.exitCode = 1;
});
