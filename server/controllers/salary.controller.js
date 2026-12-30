// HTTP handling for effective-dated salary terms. Only messages meant for HR are returned; anything
// else is reported as a general failure and logged without the salary figures.
export const createSalaryController = (service, documents) => {
  const handle = (work, status = 200) => async (req, res) => {
    try {
      return res.status(status).json({ success: true, data: await work(req) });
    } catch (error) {
      if (error.statusCode) {
        return res.status(error.statusCode).json({
          success: false, message: error.message,
          ...(error.code ? { code: error.code } : {}),
          ...(error.contractCheck ? { contractCheck: error.contractCheck } : {}),
        });
      }
      console.error(`[Salary] Request failed: ${error.code || error.name || "error"}`);
      return res.status(500).json({ success: false, message: "The salary request could not be processed." });
    }
  };
  return {
    // The salary document register (3A.3.2). Absent when the controller is built without a register service.
    ...(documents ? {
      listDocuments: handle((req) => documents.list(req.params.employeeId, req.query.month)),
      applicable: handle((req) => documents.applicable(req.params.employeeId, req.query.month)),
      createDocument: handle((req) => documents.create(req.params.employeeId, req.body || {}, req.user), 201),
      updateDocument: handle((req) => documents.update(req.params.id, req.body || {}, req.user)),
      supersedeDocument: handle((req) => documents.supersede(req.params.id, req.body || {}, req.user)),
      withdrawDocument: handle((req) => documents.withdraw(req.params.id, req.body || {}, req.user)),
    } : {}),
    listForEmployee: handle((req) => service.listForEmployee(req.params.employeeId)),
    resolve: handle((req) => service.resolve(req.params.employeeId, req.query.month)),
    payrollEligibility: handle((req) => service.payrollEligibility(req.params.employeeId, req.query.month)),
    resolveDiscrepancy: handle((req) => service.resolveDiscrepancy(req.params.id, req.body || {}, req.user)),
    prepareFromDocument: handle((req) => service.prepareFromDocument(req.body || {}, req.user), 201),
    create: handle((req) => service.create(req.params.employeeId, req.body || {}, req.user), 201),
    update: handle((req) => service.update(req.params.id, req.body || {}, req.user)),
    confirm: handle((req) => service.confirm(req.params.id, req.body || {}, req.user)),
    reconfirm: handle((req) => service.reconfirm(req.params.id, req.body || {}, req.user)),
    withdraw: handle((req) => service.withdraw(req.params.id, req.body || {}, req.user)),
  };
};
