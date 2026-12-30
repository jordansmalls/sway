import express from "express";
import { protect } from "../middlewares/auth.middleware";
import { djLimiter } from "../middlewares/rate-limiters/dj.limiter";
import {
    clearLibrary,
    deleteCrate,
    getCrateDetail,
    getLibraryTrends,
    importLibrary,
    listCrates,
    matchTracks,
    searchLibraryTracks,
} from "../controllers/library.controller";

const router = express.Router();

router.use(protect, djLimiter);
router.use(express.json({ limit: "15mb" }));

router.post("/import", importLibrary);
router.get("/trends", getLibraryTrends);
router.get("/tracks", searchLibraryTracks);
router.get("/crates", listCrates);
router.get("/crates/:crateId", getCrateDetail);
router.post("/match", matchTracks);
router.delete("/crates/:crateId", deleteCrate);
router.delete("/", clearLibrary);

export default router;
