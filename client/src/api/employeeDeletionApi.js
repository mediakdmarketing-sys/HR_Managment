/**
 * Employee Deletion Management API
 * 
 * API functions for employee deletion, archival, and restoration operations.
 */

import axios from "axios";

const API_BASE = import.meta.env.VITE_API_URL ?? "http://localhost:5000/api";
const API = `${API_BASE}/users`;

/**
 * Get deletion impact preview for an employee
 */
export const getDeletionImpact = async (employeeId) => {
  try {
    const response = await axios.get(`${API}/${employeeId}/deletion-impact`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Get list of data categories and deletion rules
 */
export const getDeletionCategories = async () => {
  try {
    const response = await axios.get(`${API}/deletion-categories`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Delete all eligible employee data
 */
export const deleteAllEligible = async (employeeId) => {
  try {
    const response = await axios.post(`${API}/${employeeId}/delete-all-eligible`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Delete selected data categories
 */
export const deleteSelectedData = async (employeeId, categories) => {
  try {
    const response = await axios.post(`${API}/${employeeId}/delete-selected`, {
      categories,
    });
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Archive an employee
 */
export const archiveEmployee = async (employeeId, reason = "") => {
  try {
    const response = await axios.post(`${API}/${employeeId}/archive`, {
      reason,
    });
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Restore an archived employee
 */
export const restoreEmployee = async (employeeId) => {
  try {
    const response = await axios.post(`${API}/${employeeId}/restore`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Get list of archived employees
 */
export const getArchivedEmployees = async () => {
  try {
    const response = await axios.get(`${API}/archived`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};

/**
 * Delete an employee profile that has no linked records, without archiving it first.
 * A 409 with `blockers` means records were found; the server checks this itself.
 */
export const deleteEmployeeProfile = async (employeeId) => {
  try {
    const response = await axios.post(`${API}/${employeeId}/delete-profile`);
    return response.data.data;
  } catch (error) {
    throw error.response?.data || error;
  }
};
