import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { API_PREFIX } from "./constants.js";
import userRouter from "./routes/user.routes.js";
import ticketRouter from "./routes/ticket.routes.js";
import permissionRouter from "./routes/permission.routes.js";
import { notFound, errorHandler } from "./middlewares/error.middleware.js";

const app = express();

// CORS_ORIGIN is "*" or a comma-separated list. Cookies (credentials) are only
// allowed with an explicit list, since browsers reject "*" with credentials.
const corsOrigin = (process.env.CORS_ORIGIN || "*").trim();
app.use(
  cors(
    corsOrigin === "*"
      ? { origin: "*" }
      : { origin: corsOrigin.split(",").map((o) => o.trim()), credentials: true }
  )
);

app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));
app.use(cookieParser());

app.get(`${API_PREFIX}/health`, (req, res) => res.json({ success: true, message: "OK" }));
app.use(`${API_PREFIX}/users`, userRouter);
app.use(`${API_PREFIX}/tickets`, ticketRouter);
app.use(`${API_PREFIX}/permissions`, permissionRouter);

app.use(notFound);
app.use(errorHandler);

export { app };
