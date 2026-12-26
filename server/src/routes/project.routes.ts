import { Router } from "express";
import type { ProjectController } from "../controller/project.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";
import {
    createProjectValidators,
    updateProjectValidators,
    updateInstructionsValidators,
    projectIdValidator,
} from "../validators/project.validators.js";
import { validate } from "../middleware/validate.middleware.js";

export function createProjectRouter(controller: ProjectController) {
    const router = Router();

    /**
     * @middleware
     * Requires authentication for all project routes.
     */
    router.use(requireAuth);

    /**
     * @route POST /
     * @description Creates a new project for the authenticated user.
     * @access Private
     */
    router.post(
        "/",
        createProjectValidators,
        validate,
        controller.create
    );

    /**
     * @route GET /
     * @description Retrieves all projects belonging to the authenticated user.
     * @access Private
     */
    router.get("/", controller.list);

    /**
     * @route PATCH /:projectId/rename
     * @description Renames an existing project.
     * @access Private
     * @param {string} projectId - MongoDB project ID.
     */
    router.patch(
        "/:projectId/rename",
        projectIdValidator,
        updateProjectValidators,
        validate,
        controller.rename
    );

    /**
     * @route PATCH /:projectId/instructions
     * @description Updates the instructions of an existing project.
     * @access Private
     * @param {string} projectId - MongoDB project ID.
     */
    router.patch(
        "/:projectId/instructions",
        projectIdValidator,
        updateInstructionsValidators,
        validate,
        controller.updateInstructions
    );

    /**
     * @route DELETE /:projectId
     * @description Deletes an existing project.
     * @access Private
     * @param {string} projectId - MongoDB project ID.
     */
    router.delete(
        "/:projectId",
        projectIdValidator,
        validate,
        controller.delete
    );

    return router;
}