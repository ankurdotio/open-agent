import { body, param, query } from "express-validator";

/**
 * @description Validates the request body when creating a project.
 */
export const createProjectValidators = [
    body("title")
        .exists().withMessage("Title is required").bail()
        .isString().withMessage("Title should be a string").bail()
        .trim()
        .notEmpty().withMessage("Title cannot be empty"),

    body("instructions")
        .optional()
        .isString().withMessage("Instructions must be a string").bail()
        .trim()
        .isLength({ max: 4000 })
        .withMessage("Instructions must be at most 4000 characters"),
];

/**
 * @description Validates the project ID in route parameters.
 */
export const projectIdValidator = [
    param("projectId")
        .exists().withMessage("Project ID is required").bail()
        .isMongoId().withMessage("Invalid project ID"),
];

/**
 * @description Validates the request body when renaming a project.
 */
export const updateProjectValidators = [
    body("title")
        .exists().withMessage("Title is required").bail()
        .isString().withMessage("Title should be a string").bail()
        .trim()
        .notEmpty().withMessage("Title cannot be empty")
        .isLength({ max: 100 })
        .withMessage("Title must be at most 100 characters"),
];

/**
 * @description Validates the request body when updating project instructions.
 */
export const updateInstructionsValidators = [
    body("instructions")
        .exists().withMessage("Instructions are required").bail()
        .isString().withMessage("Instructions must be a string").bail()
        .trim()
        .isLength({ max: 4000 })
        .withMessage("Instructions must be at most 4000 characters"),
];

export const projectPaginationValidator = [
    query("page")
        .optional()
        .isInt({ min: 1 })
        .withMessage("Page must be a positive integer")
        .toInt(),

    query("limit")
        .optional()
        .isInt({ min: 1, max: 100 })
        .withMessage("Limit must be an integer between 1 and 100")
        .toInt(),
];