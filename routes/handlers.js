const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const NewUser = require('../models/User');
const NewClient = require('../models/Client');
const NewRequirment = require('../models/Requirement');
const CandidateModel = require('../models/Candidate');
const asyncHandler = require('../middleware/asyncHandler');
const { validateObjectId, isValidObjectId } = require('../middleware/validateObjectId');
const { upload, uploadFields, candidateDocumentUpload, jdPdfUpload } = require('../config/multer');
const {
  loadCandidateDocumentContext,
  canUserAccessCandidateDocuments,
  updateCandidateDocuments,
  resolveDocumentForDownload,
  unlinkStoredUploadSafely,
  toWebUploadPath,
  rememberUploadedOriginalFilename,
  stampNewUploadTitle,
  contentDispositionInline,
  buildDocumentPreviewPath,
  ALLOWED_DOCUMENT_FIELDS,
} = require('../services/candidateDocumentUpdate.service');
const { sendEmailSafely } = require('../config/mail');
const {
  getAdminAnalytics,
  getAdminSourceProfiles,
  getRecruiterTlRequirementDetails,
  computeRequirementFunnel,
  flattenUploadedCandidates,
} = require('../services/adminAnalytics.service');
const { getEmployeeWorkSummary } = require('../services/employeeWorkSummary.service');
const {
  markNotificationAsRead,
  markAllNotificationsAsRead,
  countUnreadPersistedNotifications,
} = require('../services/statusRemarkNotification.service');
const { authorizeRoles } = require('../middleware/auth');
const { checkDuplicateCandidate } = require('../services/candidateDuplicate.service');
const {
  getTodayMonitorForUser,
  getRecruiterWorkLogForUser,
  getUpcomingInterviewsForUser,
  getNotificationsForUser,
} = require('../services/workflow.service');
const {
  getTrackingSummary,
  getStageCandidates,
} = require('../services/trackingDashboard.service');
const {
  getRequirementsForTeamLead,
  getTeamLeadRequirementsByScope,
  getRequirementsForUser,
  getTeamLeadClientContext,
  userCanAccessRequirement,
  attachRequirementToTeamLead,
  linkRequirementToMatchingTeamLeads,
  excludeRequirementFromTeamLead,
} = require('../utils/teamLeadRequirements');
const {
  buildTeamLeadProfileAccess,
  candidateRowVisibleToTeamLead,
  classifyTeamLeadRequirement,
  findRequirementByKey,
  resolveTeamLeadRequirementAccess,
  authorizeTeamLeadProfileStatusUpdate,
  authorizeTeamLeadProfileView,
} = require('../utils/teamLeadProfileAccess');
const {
  REQUIREMENT_TYPE_OPTIONS,
  isValidRequirementType,
  isRequirementWorkBlocked,
  getUploadedDateOnReopen,
  normalizeRequirementType,
} = require('../utils/requirementType');
const {
  appendRemarkToStatusEntry,
  getLatestStatusEntry,
  serializeCandidateStatusHistory,
  serializeStatusEntry,
} = require('../utils/statusRemarks');
const {
  canManageRequirementPriority,
  isValidRequirementPriority,
  normalizeRequirementPriority,
} = require('../utils/requirementPriority');
const { getPriorityProfileReminderStatus } = require('../utils/priorityProfileReminder');
const {
  summarizeRequirementCandidates,
  buildCandidateReqIdValues,
} = require('../utils/requirementCandidateCounts');
const {
  getRequirementCreatorId,
  buildCreatorInfoMap,
} = require('../utils/requirementCreator');
const {
  enrichRequirementWithClientName,
  enrichRequirementsWithClientNames,
  syncRequirementsForClientRename,
  resolveRequirementClientUpdate,
} = require('../utils/requirementClient');
const { importRequirements } = require('../services/requirementImport.service');
const { importClients } = require('../services/clientImport.service');
const { hashPassword } = require('../utils/password');
const { activeUserFilter, INACTIVE_STATUS, isActiveUser } = require('../utils/userStatus');
const { isSupportedUserType, isAdminOrHrRole } = require('../utils/constants');
const {
  claimRequirement,
  unclaimRequirement,
  validateUploadAllowed,
  syncRequirementCandidateCount,
  enrichRequirementWorkflow,
  enrichRequirementsWorkflow,
  canUserEditRequirement,
  canUserViewRequirement,
  getCreatedBy,
  hasUserClaimed,
  isUserAssignedToRequirement,
  canUserAssignRequirement,
} = require('../services/requirementWorkflow.service');
const {
  parseAssignedMemberIds,
  normalizeAssignedMembers,
  assignRequirementToMembers,
  getAssignableMembers,
  userHasRequirement,
  addRequirementToUserIfMissing,
  appendAssignedMemberIfMissing,
} = require('../services/requirementMemberAssignment.service');
const { canTeamLeadManageRequirement } = require('../utils/requirementVisibility');
const { validateAssessments } = require('../utils/requirementAssessments');
const {
  getManualProfileUploadEnabled,
  getProfileUploadEnabled,
  computeUploadDisplayState,
  setProfileUploadEnabled,
  removeUserUploadSetting,
  attachProfileUploadEnabled,
  applyUserUploadSettingsToUpdate,
} = require('../utils/requirementUploadSettings.util');
const { canUserManageUploadStatus } = require('../services/requirementUploadPermission.service');
const {
  buildJdPublicPath,
  resolveJdAbsolutePath,
  deleteJdFileIfExists,
} = require('../utils/requirementJd');
const { getRejectedCandidatesReport } = require('../services/rejectedCandidates.service');
const { getMySourcedProfiles } = require('../services/mySourcedProfiles.service');
const {
  searchDashboardSourceProfiles,
  listTeamLeadSourceProfiles,
  canAuthenticatedUserViewSourceProfile,
} = require('../services/sourceProfileSearch.service');
const {
  isRejectedStatus,
  getLatestStatus,
  isActiveCandidate,
} = require('../utils/candidateStatusMap');
const { appendCandidateStatusHistory, CandidateStatusUpdateError } = require('../services/candidateStatusUpdate.service');
const { offerWorkflowService } = require('../services/offerWorkflow.service');
const { candidateOwnedByUser } = require('../utils/candidateOwnership.util');

module.exports = (app) => {
 app.get("/loggedinuserdata/:email", asyncHandler(async (req, res) => {
    const { email } = req.params;
    if (!email) {
        return res.status(400).json({ status: "Failed", msg: "Email is required" });
    }
    const loggedinuserdata = await NewUser.find({ Email: email }).select('-Password');
    res.json(loggedinuserdata);
}));

// app.post("/newUser",upload.array("ProfilePic"),async(req,res)=>{

//     let userArr=await NewUser.find().and({Email:req.body.Email});
//     if (userArr.length>0) {
//         res.json({status:"failure",msg:"Email already Exist❌"});
//     }else{
//     try{
//         let newUser = new NewUser({          
//             EmpCode:req.body.EmpCode,
//             EmployeeName:req.body.EmployeeName,
//             Email:req.body.Email,
//             Password:req.body.Password,
//             UserType:req.body.UserType,
//             ProfilePic:req.files[0].path,
//             Status:req.body.Status,
//             token:req.body.Token,
//             CreatedBy:req.body.CreatedBy,
//             Team:req.body.Team

//         });
//         await newUser.save();
//         res.json({status:"Success",msg:" User Created Successfully✅"});
//     }catch(error){
//         res.json({status:"Failed",error:error,msg:"Invalid Details ❌"});
//         console.log(error)
//     }
//     }
// }
// );

app.post("/newUser", upload.array("ProfilePic"), asyncHandler(async (req, res) => {
    const { EmpCode, EmployeeName, Email, Password, UserType, Status, Token, CreatedBy, Team } = req.body;

    if (!EmpCode || !EmployeeName || !Email || !Password || !UserType || !Status) {
        return res.status(400).json({ status: "failure", msg: "Required fields are missing" });
    }

    if (!isSupportedUserType(UserType)) {
        return res.status(400).json({ status: "failure", msg: "Invalid UserType" });
    }

    const userArr = await NewUser.find({ Email });
    if (userArr.length > 0) {
        return res.status(409).json({ status: "failure", msg: "Email already Exist❌" });
    }

    const profilePicPath = req.files?.length
        ? `/uploads/${path.basename(req.files[0].path)}`
        : '';

    const hashedPassword = await hashPassword(Password);

    const newUser = new NewUser({
        EmpCode,
        EmployeeName,
        Email,
        Password: hashedPassword,
        UserType,
        ...(profilePicPath ? { ProfilePic: profilePicPath } : {}),
        Status,
        token: Token,
        CreatedBy,
        Team
    });

    await newUser.save();
    res.json({ status: "Success", msg: "User Created Successfully✅" });
}));

app.get("/userDetailsHome", asyncHandler(async (req, res) => {
    const userDetailshome = await NewUser.find().select('-Password');
    res.json(userDetailshome);
}));

app.get('/api/assignable-members', asyncHandler(async (req, res) => {
    const members = await getAssignableMembers();
    res.json(members);
}));

// Assign Clients to Users
app.get('/userDetailstoAssignClient/:clientId', async (req, res) => {
    const clientId = req.params.clientId;

    try {
        // Find users who do not have the specified client ID in their Clients array
        const userDetails = await NewUser.find({
            UserType: { $in: ["User", "TeamLead"] },
            Clients: { $ne: clientId },
            ...activeUserFilter,
        });

        // Get the count of users
        const count = userDetails.length;

        // Now, to get the count of users for each clientId in the Clients array
        const clientCounts = await NewUser.aggregate([
            { $unwind: "$Clients" },  // Deconstruct the Clients array
            { $group: {
                _id: "$Clients",  // Group by clientId
                userCount: { $sum: 1 },  // Count the number of users for each clientId
                users: { $push: "$$ROOT" }  // Push the entire user document
            }},
            { $lookup: {
                from: 'clients',  // The name of the collection for clients (adjust if necessary)
                localField: '_id',
                foreignField: '_id',
                as: 'clientInfo'  // Join client info based on clientId
            }},
            { $unwind: "$clientInfo" },  // Optional: to flatten the client info
            { $project: {
                _id: 0,  // Exclude the default _id
                clientId: "$_id",  // Include the clientId
                userCount: 1,
                users: 1,
                clientName: "$clientInfo.name"  // Assuming the Client schema has a name field
            }}
        ]);

        res.json({ count, userDetails, clientCounts });
    } catch (error) {
        res.status(500).json({ message: "Server Error", error });
    }
});

app.get('/userDetailsofAssignedClient/:clientId', async (req, res) => {
    const clientId = req.params.clientId;
    
    try {
        // Find users who do not have the specified client ID in their Clients array
        const userDetails = await NewUser.find({
            UserType: { $in: ["User", "TeamLead"] },
            Clients: { $in: clientId },
            ...activeUserFilter,
        });
 // Get the count of users
 const count = userDetails.length;

 res.json({ count, userDetails });
    } catch (error) {
        res.status(500).json({ message: "Server Error", error });
    }
});

// Assign Requirement to Users
app.get('/userDetailstoAssignRequirement/:reqId/:userId', async (req, res) => {
    const { reqId, userId } = req.params;
   
    try {
        // Find the user with the provided userId to get their team members
        const user = await NewUser.findById(userId);
        
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Get the user's Team array (assuming it's an array of user IDs)
        const teamIds = user.Team; // This is an array of user IDs

        // If the user has no team, return an empty array for team members
        if (!teamIds || teamIds.length === 0) {
            return res.json({ teamMembers: [], requirementDetails: null });
        }

        // Find the team members who do not have the specified reqId in their Requirements array
        const teamMembers = await NewUser.find({
            _id: { $in: teamIds },
            UserType: { $in: ['User'] },
            Requirements: { $ne: reqId },
            ...activeUserFilter,
        });

        // Find the requirement details using the reqId from the NewRequirement schema
        const requirementDetails = await NewRequirment.findById(reqId);
        
        if (!requirementDetails) {
            return res.status(404).json({ message: "Requirement not found" });
        }

        // Return both team members and the requirement details
        const requirementWithClientName = await enrichRequirementWithClientName(requirementDetails);
        const enrichedRequirement = await enrichRequirementWorkflow(requirementWithClientName, user);

        res.json({
            teamMembers,
            requirementDetails: enrichedRequirement,
        });
    } catch (error) {
        res.status(500).json({ message: "Server Error", error });
    }
});

app.get('/userDetailsofAssignedRequirement/:reqId/:userId', async (req, res) => {
    const reqId = req.params.reqId;
    const userId = req.params.userId;

    try {
        // Step 1: Find the user to get their Team array
        const user = await NewUser.findById(userId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const teamIds = user.Team; // Get the Team array

        // Step 2: Find users in the Team who have the specified reqId in their Requirements
        const userDetails = await NewUser.find({
            UserType: { $in: ['User'] },
            Requirements: reqId,
            _id: { $in: teamIds },
            ...activeUserFilter,
        });

        const requirement = await NewRequirment.findById(reqId);
        const requirementWithClientName = await enrichRequirementWithClientName(requirement);
        res.json(attachProfileUploadEnabled(requirementWithClientName, userDetails));
    } catch (error) {
        res.status(500).json({ message: "Server Error", error });
    }
});
// Route to get users with UserType 'User'
app.get("/getUserDataToADDtoTeam/:id", async (req, res) => {
    try {
        const userId = req.params.id; // Get the user ID from the params

        // Step 1: Find the user by their ID and get their Team array
        const user = await NewUser.findById(userId, "Team");
        
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Step 2: Get all users with UserType 'User'
        const allUsers = await NewUser.find({ UserType: 'User', ...activeUserFilter });

        const teamIds = (user.Team || []).map((memberId) => memberId.toString());

        const teamMembers = allUsers.filter((otherUser) =>
            teamIds.includes(otherUser._id.toString())
        );

        const nonTeamMembers = allUsers.filter((otherUser) =>
            !teamIds.includes(otherUser._id.toString())
        );

        // Step 5: Respond with team members and non-team members
        res.json({
            teamMembers,
            nonTeamMembers,
        });
    } catch (err) {
        // Handle errors (e.g., database issues)
        console.error("Error:", err);
        res.status(500).json({ message: "Internal Server Error" });
    }
});

app.delete("/deleteUser/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!validateObjectId(id, res, 'User ID')) return;

    const result = await NewUser.deleteOne({ _id: id });
    if (result.deletedCount === 0) {
        return res.status(404).json({ status: "failure", msg: "User not found" });
    }
    res.json({ status: "success", msg: "User Deleted Successfully✅" });
}));

app.get("/getUserData/:id", async (req, res) => {
    try {
        // Find the user by the given ID
        const user = await NewUser.findById(req.params.id).select('-Password -token -verifytoken');

        if (!user) {
            return res.status(404).json({ msg: 'User not found' });
        }

        // Extract the Team array (which contains user IDs)
        const teamUserIds = user.Team;

        // Find the details of all users whose IDs are in the Team array
        const teamUserDetails = await NewUser.find({
            _id: { $in: teamUserIds },
            ...activeUserFilter,
        }).select('-Password -token -verifytoken');

        // Combine user data and team details into a single response object
        const response = {
            userDetails: user,
            teamDetails: teamUserDetails
        };

        // Respond with the combined user and team details
        res.json(response);
    } catch (err) {
        console.error("Error fetching user data:", err);
        res.status(500).json({ msg: "Internal Server Error" });
    }
});
app.get("/getUserdatatoUpdate/:id", async (req, res) => {
    try {
        // Step 1: Find the user by their ID
        const user = await NewUser.findById(req.params.id).select('-Password -token -verifytoken');

        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        // Step 2: Get the team member IDs from the user's Team field
        const teamMemberIds = user.Team;

        // Step 3: Fetch the details of the team members based on the IDs in the Team array
        const teamMembers = await NewUser.find({
            _id: { $in: teamMemberIds },
            ...activeUserFilter,
        }).select('-Password -token -verifytoken');

        // Step 4: Respond with both user details and team members details
        res.json({
            user: user,
            teamMembers: teamMembers
        });
    } catch (err) {
        // Handle errors
        console.error("Error:", err);
        res.status(500).json({ message: "Internal Server Error" });
    }
});

 // app.get("/getUserdatatoUpdate/:id",async(req,res)=>{
 //    let userdetails = await NewUser.findById({_id:req.params.id});
 //    res.json(userdetails); 
 // }) 
// Assuming you are using Express and Mongoose
app.put('/updateUser/:id', async (req, res) => {
    const { id } = req.params;
    const { name, Code, email, status, usertype, profile, Team } = req.body;

    try {
        // Fetch the current user
        const currentUser = await NewUser.findById(id);

        if (!currentUser) {
            return res.status(404).json({ msg: 'User not found' });
        }

        if (!isSupportedUserType(usertype)) {
            return res.status(400).json({ status: 'failure', msg: 'Invalid UserType' });
        }

        // Merge team members only when usertype is TeamLead; replace selection and keep active users
        let teamObjectIds = currentUser.Team;
        if (usertype === "TeamLead" && Array.isArray(Team)) {
            const activeTeamMembers = await NewUser.find({
                _id: { $in: Team },
                UserType: 'User',
                ...activeUserFilter,
            }).select('_id');

            teamObjectIds = activeTeamMembers.map((member) => member._id);
        }

        const updatedUser = await NewUser.findByIdAndUpdate(
            id,
            { 
                EmployeeName: name,
                EmpCode: Code,
                Email: email,
                Status: status,
                UserType: usertype,
                ProfilePic: profile,
                Team: teamObjectIds,
            },
            { new: true }
        ).select('-Password -token -verifytoken');

        if (updatedUser && status === INACTIVE_STATUS && currentUser.Status !== INACTIVE_STATUS) {
            await NewUser.updateMany(
                { Team: id },
                { $pull: { Team: id } }
            );
        }

        if (updatedUser) {
            res.json({ msg: 'User updated successfully', updatedUser });
        } else {
            res.status(404).json({ msg: 'User not found' });
        }
    } catch (err) {
        console.error(err);
        res.status(500).json({ msg: 'Error updating user' });
    }
});

 app.post("/addClient", upload.none(), asyncHandler(async (req, res) => {
    const { ClientCode, ClientName, Services, Location, Name, Spoc, MobileNumber, Email, Name1, Spoc1, MobileNumber1, Email1, Name2, Spoc2, MobileNumber2, Email2 } = req.body;

    if (!ClientCode || !ClientName) {
        return res.status(400).json({ status: "failure", msg: "Client Code and Client Name are required" });
    }

    const clientArr = await NewClient.find({ ClientCode });
    if (clientArr.length > 0) {
        return res.status(409).json({ status: "failure", msg: "Client Code already Exist❌" });
    }

    const newClient = new NewClient({
        ClientCode,
        ClientName,
        Services,
        Location,
        Name,
        Spoc,
        MobileNumber,
        Email,
        Name1,
        Spoc1,
        MobileNumber1,
        Email1,
        Name2,
        Spoc2,
        MobileNumber2,
        Email2,
    });

    await newClient.save();
    res.json({ status: "Success", msg: " Client Created Successfully✅" });
}));

app.get("/ClientsList", async (req, res) => {
    try {
        const [clientsList, allusersCount, activeUsers] = await Promise.all([
            NewClient.find(),
            NewUser.countDocuments({ UserType: { $in: ['User', 'TeamLead'] } }),
            NewUser.find({ Status: "Active", Clients: { $exists: true, $ne: [] } }).select('Clients'),
        ]);

        const clientUserCounts = clientsList.map((client) => {
            const userCount = activeUsers.filter((user) =>
                (user.Clients || []).some((clientId) => clientId.toString() === client._id.toString())
            ).length;

            return {
                clientId: client._id,
                clientCode: client.ClientCode,
                clientName: client.ClientName,
                userCount,
                userTypeCounts: allusersCount,
                clientDetails: {
                    location: client.Location,
                    typeOfService: client.Services,
                },
            };
        });

        res.json({ clientUserCounts });
    } catch (error) {
        res.status(500).json({ message: "Server Error", error });
    }
});

app.get("/allUsersCount", asyncHandler(async (req, res) => {
    const allusers = await NewUser.find({
        UserType: { $in: ['User', 'TeamLead'] }
    });
    res.json(allusers.length);
}));

app.get("/ClientsList/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!validateObjectId(id, res, 'Client ID')) return;

    const clientsList = await NewClient.find({ _id: id });
    if (clientsList.length === 0) {
        return res.status(404).json({ status: "Failed", msg: "Client not found" });
    }
    res.json(clientsList);
}));

app.get("/clientDetails", asyncHandler(async (req, res) => {
    const clientdetails = await NewClient.find();
    res.json(clientdetails);
}));

app.delete("/deleteClient/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!validateObjectId(id, res, 'Client ID')) return;

    const result = await NewClient.deleteOne({ _id: id });
    if (result.deletedCount === 0) {
        return res.status(404).json({ status: "failure", msg: "Client not found" });
    }
    res.json({ status: "success", msg: "Client Deleted Successfully✅" });
}));

 app.get("/getClientdatatoUpdate/:id", asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!validateObjectId(id, res, 'Client ID')) return;

    const clientdetails = await NewClient.findById(id);
    if (!clientdetails) {
        return res.status(404).json({ status: "Failed", msg: "Client not found" });
    }
    res.json(clientdetails);
}));
app.put("/UpdateClient/:id", async(req,res)=>{
    // console.log(req.params.id);
    try {
        let previousClientName = '';
        if (req.body.ClientName?.length > 0) {
          const existingClient = await NewClient.findById(req.body.id).select('ClientName').lean();
          previousClientName = existingClient?.ClientName || '';
        }

        if(req.body.ClientCode.length>0){
          await NewClient.updateOne({_id:req.body.id},
            {ClientCode:req.body.ClientCode});
        }
        if(req.body.ClientName.length>0){
            const newClientName = req.body.ClientName;
            await NewClient.updateOne({_id:req.body.id},
              {ClientName: newClientName});
            await syncRequirementsForClientRename(req.body.id, previousClientName, newClientName);
          }
          if(req.body.Services.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Services:req.body.Services});
          }
          if(req.body.Location.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Location:req.body.Location});
          }
          if(req.body.Email.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Email:req.body.Email});
          }
          if(req.body.Email1.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Email1:req.body.Email1});
          }
          if(req.body.Email2.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Email2:req.body.Email2});
          }
          if(req.body.MobileNumber.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {MobileNumber:req.body.MobileNumber});
          }
          if(req.body.MobileNumber1.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {MobileNumber1:req.body.MobileNumber1});
          }
          if(req.body.MobileNumber2.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {MobileNumber2:req.body.MobileNumber2});
          }
          if(req.body.Name.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Name:req.body.Name});
          }
          if(req.body.Name1.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Name1:req.body.Name1});
          }
          if(req.body.Name2.length>0){
            await NewClient.updateOne({_id:req.body.id},
              {Name2:req.body.Name2});
          }
          if(req.body.Spoc.length>0){
            await NewClient.updateOne({_id:req.body.id},
              { Spoc:req.body. Spoc});
          }
          if(req.body.Spoc1.length>0){
            await NewClient.updateOne({_id:req.body.id},
              { Spoc1:req.body. Spoc1});
          }
          if(req.body.Spoc2.length>0){
            await NewClient.updateOne({_id:req.body.id},
              { Spoc2:req.body. Spoc2});
          }
        res.json({status:"success",msg:" Details Updated Successfully✅"});
        
      } catch (error) {
        res.json({status:"failure",msg:"Didn't Updated all ☹️"});
        console.log(error);
      }
})

app.post("/newRequirment", jdPdfUpload.single('jdPdf'), async(req,res)=>{ 
    try{
        const assessmentValidation = validateAssessments(req.body.assessments);
        if (!assessmentValidation.ok) {
          if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
          return res.json({ status: 'Failed', msg: assessmentValidation.message });
        }

        const contractType = String(req.body.typeOfContract || '').trim();
        if (!contractType || !['FTE', 'C2H', 'FTE/C2H'].includes(contractType)) {
          if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
          return res.json({ status: 'Failed', msg: 'Type Of Contract (FTE, C2H, or FTE/C2H) is required.' });
        }

        let newRequirment = new NewRequirment({
          regId:req.body.regId,
          client:req.body.client,
          typeOfContract: contractType,
          startDate:req.body.startDate,
          duration:req.body.duration,
          location:req.body.location,
          sourceCtc:req.body.sourceCtc,
          ectc: req.body.ectc || '',
          qualification:req.body.qualification,
          yearsExperience:req.body.yearsExperience,
          relevantExperience:req.body.relevantExperience,
          skill:req.body.skill,
          role:req.body.role,
          requirementtype: normalizeRequirementType(req.body.requirmentType || req.body.requirementtype),
          update:req.body.update,
          uploadedBy:req.body.uploadedBy,
          createdBy: req.body.uploadedBy || req.user?.id || '',
          claimStatus: 'Assigned',
          clientId: req.body.clientId ? String(req.body.clientId) : '',
          numberOfPositions: req.body.numberOfPositions || 1,
          workMode: req.body.workMode || '',
          hiringManager: req.body.hiringManager || '',
          noticePeriodDays: req.body.noticePeriodDays || '',
          expectedOnboardDate: req.body.expectedOnboardDate || undefined,
          interviewProcess: req.body.interviewProcess || '',
          remarks: req.body.remarks || '',
          assessments: assessmentValidation.assessments,
          ...(req.file ? {
            jdPdf: buildJdPublicPath(req.file),
            jdPdfOriginalName: req.file.originalname,
          } : {}),
        });
        await newRequirment.save();

        const assignedMemberIds = parseAssignedMemberIds(req.body.assignedMembers);
        const assignerId = req.body.uploadedBy || req.user?.id || '';

        if (assignedMemberIds.length) {
          await assignRequirementToMembers(newRequirment, assignedMemberIds, assignerId);
        } else {
          if (req.body.uploadedBy) {
            await attachRequirementToTeamLead(req.body.uploadedBy, newRequirment._id);
          }
          await linkRequirementToMatchingTeamLeads(newRequirment);
        }

        res.json({status:"Success",msg:" Requirment Added Successfully✅"});
    }catch(error){
        if (req.file) {
          deleteJdFileIfExists(buildJdPublicPath(req.file));
        }
        res.json({status:"Failed",error:error,msg: error.message || "Invalid Details ❌"});
        console.log(error);       
    }
});

app.get('/getrequirements', async (req, res) => {
    try {
      const requirements = await NewRequirment.find();
      const enriched = await enrichRequirementsWithClientNames(requirements);
      res.json(enriched);
    } catch (err) {
      res.json({ status: "Error", msg: err.message });
    }
  });

  app.get('/getTeamrequirements/:userId', async (req, res) => {
    const { userId } = req.params;

    try {
        // Step 1: Find the user by userId
        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: "Error", msg: "User not found" });
        }

        const scope = req.query.scope || 'all';
        const allRequirements = await getTeamLeadRequirementsByScope(user, {
          scope,
          withSource: true,
          lean: true,
        });

        if (allRequirements.length === 0) {
            return res.json([]);
        }

        const teamIds = user.Team || [];

        if (!teamIds.length) {
            const enrichedRequirements = await enrichRequirementsWithClientNames(allRequirements);
            const result = enrichedRequirements.map((req) => ({
                requirement: req,
                requirementSource: req.requirementSource || 'Assigned',
                assignedCount: 0,
                totalTeamCount: 0,
            }));
            return res.json(result);
        }

        // Step 5: Find the team members from the NewUser schema
        const teamMembers = await NewUser.find({
            _id: { $in: teamIds },
            ...activeUserFilter,
        });

        if (!teamMembers || teamMembers.length === 0) {
            return res.status(404).json({ status: "Error", msg: "No team members found" });
        }

        // Total team member count
        const totalTeamCount = teamMembers.length;

        // Step 6: Count assigned team members per requirement in one aggregation
        const teamObjectIds = teamMembers.map((member) => member._id);
        const assignmentCounts = await NewUser.aggregate([
            { $match: { _id: { $in: teamObjectIds }, Status: { $in: ['Active'] } } },
            { $unwind: '$Requirements' },
            { $group: { _id: '$Requirements', count: { $sum: 1 } } },
        ]);
        const assignedCountByReq = assignmentCounts.reduce((acc, item) => {
            acc[item._id.toString()] = item.count;
            return acc;
        }, {});

        const enrichedRequirements = await enrichRequirementsWithClientNames(allRequirements);

        const result = enrichedRequirements.map((req) => ({
            requirement: req,
            requirementSource: req.requirementSource || 'Assigned',
            assignedCount: assignedCountByReq[req._id.toString()] || 0,
            totalTeamCount,
        }));

        // Step 7: Return the result (requirements along with the count of team members assigned to each requirement and total team count)
        res.json(result);

    } catch (err) {
        res.status(500).json({ status: "Error", msg: err.message });
    }
});


  
  app.get('/getHomeReqData/:userId', async (req, res) => {
    const { userId } = req.params;

    try {
        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: "Error", msg: "User not found" });
        }

        let requirements = [];
        if (user.UserType === 'TeamLead') {
            requirements = await getRequirementsForTeamLead(user, { withSource: true, lean: true });
        } else if (user.UserType === 'User') {
            requirements = await getRequirementsForUser(user, { lean: true });
        }

        const requirementsWithClientNames = await enrichRequirementsWithClientNames(requirements);
        const enriched = await enrichRequirementsWorkflow(requirementsWithClientNames, user);
        res.json(enriched);
    } catch (err) {
        res.status(500).json({ status: "Error", msg: err.message });
    }
});
  
app.get('/getrequirements/:id', async (req, res) => {
    const Id = req.params.id;    
    try {
        const requirement = await NewRequirment.findById(Id);

        if (!requirement) {
            return res.status(404).json({ status: "Error", msg: "Requirement not found" });
        }

        const actorId = req.user?.id || req.query.userId;
        if (actorId) {
            const user = await NewUser.findById(actorId);
            if (user && !(await canUserViewRequirement(user, requirement))) {
                return res.status(403).json({ status: "Error", msg: "You do not have access to this requirement." });
            }
            if (user) {
                const withClientName = await enrichRequirementWithClientName(requirement);
                const enriched = await enrichRequirementWorkflow(withClientName, user);
                return res.status(200).json(enriched);
            }
        }

        const withClientName = await enrichRequirementWithClientName(requirement);
        res.status(200).json(withClientName);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ status: "Error", msg: "Server Error" });
    }
});

app.put('/claim/:id', async (req, res) => {
    const { id } = req.params;
    const { userId } = req.body;

    try {
      const result = await claimRequirement(id, req, userId);
      return res.status(result.statusCode).json(result.payload);
    } catch (err) {
      console.error('Claim requirement failed:', {
        requirementId: id,
        userId,
        errorName: err.name,
        message: err.message,
        stack: err.stack,
      });
      res.status(500).json({ status: "Fail", msg: "Server error." });
    }
  });

app.put('/unclaim/:id', async (req, res) => {
    const { id } = req.params;
    const { userId } = req.body;

    try {
      const result = await unclaimRequirement(id, req, userId);
      return res.status(result.statusCode).json(result.payload);
    } catch (err) {
      console.error('Server error:', err);
      res.status(500).json({ status: 'Fail', msg: 'Server error.' });
    }
});
   
app.get("/actions/:id/:userid", async (req, res) => {
    try {
        // Extract the requirement ID and user ID from the request parameters
        const requirementId = req.params.id;
        const userId = req.params.userid;
        
        if (!userId) {
            return res.status(401).json({ status: 'Failed', msg: 'User not authenticated' });
        }

        // Fetch the user to check their UserType
        const user = await NewUser.findById(userId);
        
        if (!user) {
            return res.status(404).json({ status: 'Failed', msg: 'User not found' });
        }

        // Find the requirement by ID
        const requirement = await NewRequirment.findById(requirementId);
        
        if (!requirement) {
            return res.status(404).json({ status: 'Failed', msg: 'Requirement not found' });
        }

        // Check if the user can access this requirement
        const canAccess = await userCanAccessRequirement(user, requirement);

        if (!canAccess) {
            return res.status(403).json({ status: 'Failed', msg: 'You do not have access to this requirement' });
        }

        // Send the requirement data as response
        const requirementWithClientName = await enrichRequirementWithClientName(requirement);
        const enriched = await enrichRequirementWorkflow(requirementWithClientName, user);
        res.json(enriched);
    } catch (error) {
        console.error('Error fetching requirement:', error);
        res.status(500).json({ status: 'Failed', msg: 'Internal server error', error: error.message });
    }
});

// // app.post('/Candidates', uploadFields, async (req, res) => {
//     try {
//         const { reqId, recruiterId, candidate } = req.body;
//        // console.log(req.body);
//         // Log candidate data for debugging
//         // console.log('Received candidate string:', candidate);

//         // Check if candidate is provided
//         if (!candidate) {
//             throw new Error('Candidate data is missing or invalid');
//         }

//         // Parse candidate data
//         let candidateData;
//         try {
//             candidateData = JSON.parse(candidate);
//         } catch (parseError) {
//             throw new Error('Failed to parse candidate data: ' + parseError.message);
//         }

//         // Attach file paths if they exist
//         if (req.files['updatedResume']) candidateData.updatedResume = req.files['updatedResume'][0].path;
//         if (req.files['ornnovaProfile']) candidateData.ornnovaProfile = req.files['ornnovaProfile'][0].path;
//         if (req.files['candidateImage']) candidateData.candidateImage = req.files['candidateImage'][0].path;

//         // Check if a record with the same reqId and recruiterId exists
//         let existingCandidate = await CandidateModel.findOne({ reqId, recruiterId });

//         if (existingCandidate) {
//             // Add the new candidate to the existing candidates array
//             existingCandidate.candidates.push(candidateData);
//             await existingCandidate.save();
//         } else {
//             // Create a new document with the candidate details
//             const newCandidate = new CandidateModel({ reqId, recruiterId, candidates: [candidateData] });
//             await newCandidate.save();
//         }

//         res.status(200).json({ message: 'Candidate data saved successfully' });
//     } catch (error) {
//         console.error('Error saving candidate data:', error);
//         res.status(500).json({ message: 'Failed to save candidate data' });
//     }
// });

function normalizeRecruiterId(recruiterId) {
    if (!recruiterId) return [];
    return Array.isArray(recruiterId) ? recruiterId.map(String) : [String(recruiterId)];
}

async function findCandidateDocsForRequirementKey(reqId) {
    const requirement = await NewRequirment.findOne({
        $or: [
            ...(isValidObjectId(reqId) ? [{ _id: reqId }] : []),
            { regId: String(reqId) },
        ],
    }).lean();

    const reqIdValues = buildCandidateReqIdValues(reqId, requirement);
    return CandidateModel.find({ reqId: { $in: reqIdValues } }).exec();
}

async function appendCandidateForRecruiter(reqId, recruiterId, candidateData) {
    const normalizedRecruiterId = normalizeRecruiterId(recruiterId);
    candidateData.recruiterId = normalizeRecruiterId(candidateData.recruiterId || recruiterId);

    const validationDoc = new CandidateModel({
        reqId: String(reqId),
        recruiterId: normalizedRecruiterId,
        candidates: [candidateData],
    });
    await validationDoc.validate();

    const updated = await CandidateModel.findOneAndUpdate(
        { reqId: String(reqId), recruiterId: normalizedRecruiterId[0] },
        {
            $push: { candidates: candidateData },
            $setOnInsert: { reqId: String(reqId), recruiterId: normalizedRecruiterId },
        },
        { upsert: true, new: true }
    );

    if (!updated) {
        throw new Error('Failed to save candidate data');
    }

    return updated;
}

app.post('/Candidates', uploadFields, async (req, res) => {
    try {
        const { reqId, recruiterId, candidate } = req.body;

        if (!candidate) {
            throw new Error('Candidate data is missing or invalid');
        }

        const uploadCheck = await validateUploadAllowed(reqId, req, recruiterId);
        if (!uploadCheck.allowed) {
            return res.status(uploadCheck.statusCode).json({ message: uploadCheck.message });
        }

        let candidateData;
        try {
            candidateData = JSON.parse(candidate);
        } catch (parseError) {
            throw new Error('Failed to parse candidate data: ' + parseError.message);
        }

        candidateData.lwd = String(candidateData.lwd || '').trim();
        candidateData.feedback = String(candidateData.feedback || '').trim();
        delete candidateData.updatedResumeOriginalName;
        delete candidateData.ornnovaProfileOriginalName;

        if (!candidateData.lwd) {
            return res.status(400).json({ message: 'LWD is required.' });
        }
        if (!candidateData.feedback) {
            return res.status(400).json({ message: 'Recruiter Feedback is required.' });
        }

        // Attach file paths if they exist and ensure proper formatting
if (req.files['updatedResume'] && req.files['updatedResume'][0]) {
    const uploadedResume = req.files['updatedResume'][0];
    const filePath = uploadedResume.path;
    candidateData.updatedResume = path.posix.join('/uploads', path.basename(filePath)); // Use path.posix to normalize slashes
    rememberUploadedOriginalFilename(candidateData, 'updatedResume', uploadedResume);
    stampNewUploadTitle(uploadedResume);
}

if (req.files['ornnovaProfile'] && req.files['ornnovaProfile'][0]) {
    const uploadedProfile = req.files['ornnovaProfile'][0];
    const filePath = uploadedProfile.path;
    candidateData.ornnovaProfile = path.posix.join('/uploads', path.basename(filePath)); // Use path.posix to normalize slashes
    rememberUploadedOriginalFilename(candidateData, 'ornnovaProfile', uploadedProfile);
    stampNewUploadTitle(uploadedProfile);
}

if (req.files['candidateImage'] && req.files['candidateImage'][0]) {
    const filePath = req.files['candidateImage'][0].path;
    candidateData.candidateImage = path.posix.join('/uploads', path.basename(filePath)); // Use path.posix to normalize slashes
}

        if (candidateData.savedStatus === 'Uploaded') {
            const duplicate = await checkDuplicateCandidate({
                email: candidateData.email,
                mobileNumber: candidateData.mobileNumber,
                reqId,
            });
            if (duplicate.isDuplicate) {
                return res.status(409).json({
                    status: 'Duplicate',
                    message: duplicate.message,
                    match: duplicate.match,
                });
            }
        }


        await appendCandidateForRecruiter(reqId, recruiterId, candidateData);

        await syncRequirementCandidateCount(reqId);

        res.status(200).json({ message: 'Candidate data saved successfully' });
    } catch (error) {
        console.error('Error saving candidate data:', error);
        const statusCode = error.name === 'ValidationError' ? 400 : 500;
        const message = error.name === 'ValidationError'
            ? error.message
            : (error.message || 'Failed to save candidate data');
        res.status(statusCode).json({ message });
    }
});


// Batch candidate counts for a recruiter across multiple requirements
app.get('/candidateCounts/:userId', async (req, res) => {
    const { userId } = req.params;
    const reqIds = req.query.reqIds ? req.query.reqIds.split(',').filter(Boolean) : null;

    if (!userId) {
        return res.status(400).json({ error: 'UserID is required' });
    }

    try {
        const query = { recruiterId: userId };
        if (reqIds && reqIds.length > 0) {
            query.reqId = { $in: reqIds };
        }

        const documents = await CandidateModel.find(query).select('reqId candidates').exec();
        const counts = {};
        const rejectedCounts = {};

        documents.forEach((doc) => {
            const uploaded = (doc.candidates || []).filter((candidate) => candidate.savedStatus === 'Uploaded');
            const active = uploaded.filter((candidate) => isActiveCandidate(candidate));
            counts[doc.reqId] = active.length;
            rejectedCounts[doc.reqId] = uploaded.filter((candidate) =>
                isRejectedStatus(getLatestStatus(candidate))
            ).length;
        });

        res.json({ counts, rejectedCounts });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch candidate counts' });
    }
});

app.get('/api/priority-profile-reminder/:userId', async (req, res) => {
    const { userId } = req.params;

    if (!userId) {
        return res.status(400).json({ error: 'UserID is required' });
    }

    try {
        const user = await NewUser.findById(userId);
        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        if (!['User', 'TeamLead'].includes(user.UserType)) {
            return res.json({ shouldRemind: false, missingCount: 0, missingRequirements: [] });
        }

        const status = await getPriorityProfileReminderStatus(user);
        res.json(status);
    } catch (error) {
        console.error('Priority profile reminder check failed:', error);
        res.status(500).json({ error: 'Failed to evaluate priority profile reminder' });
    }
});

app.get('/viewactions/:id/:userid', async (req, res) => {
    const { id, userid } = req.params;

    // Check if both id and userid are provided
    if (!id || !userid) {
        return res.status(400).json({ error: 'ID and UserID are required' });
    }

    try {
        if (req.user?.role === 'TeamLead') {
            const teamLead = await NewUser.findById(req.user.id);
            const requirementRecord = await findRequirementByKey(id);
            const { level } = await resolveTeamLeadRequirementAccess(teamLead, requirementRecord);
            if (level === 'none') {
                return res.status(403).json({ message: 'You do not have access to this requirement.' });
            }
            if (level !== 'full' && String(userid) !== String(req.user.id)) {
                return res.status(403).json({ message: 'You do not have permission to view these source profiles.' });
            }
        }

        // Find the document based on the reqId (id in this case) and recruiterId (userid)
        const requirement = await CandidateModel.findOne({ reqId: id, recruiterId: userid }).exec();

        // Check if the document is found and contains candidates
        if (requirement && requirement.candidates.length > 0) {
            const candidates = requirement.candidates;

            // Separate candidates based on savedStatus
            const savedCandidates = candidates.filter(candidate => candidate.savedStatus === 'Saved');
            const uploadedCandidates = candidates.filter(candidate => candidate.savedStatus === 'Uploaded');

            // Return separate counts and details for each status
            res.json({
                candidateCount: candidates.length,
                savedCount: savedCandidates.length,
                uploadedCount: uploadedCandidates.length,
                savedCandidates: serializeCandidateList(savedCandidates),
                uploadedCandidates: serializeCandidateList(uploadedCandidates),
                candidates: serializeCandidateList(candidates),
            });
        } else {
            res.json({ message: 'No candidates found' });
        }
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch candidates' });
    }
});

app.delete('/api/candidates/:id', authorizeRoles('Admin', 'HR', 'TeamLead'), async (req, res) => {
    try {
        const candidateId = req.params.id;

        if (req.user?.role === 'TeamLead') {
            const context = await loadCandidateDocumentContext(candidateId);
            if (context.error) {
                return res.status(context.error.statusCode).json({ message: context.error.message });
            }
            const teamLead = await NewUser.findById(req.user.id);
            const viewDecision = await authorizeTeamLeadProfileView(teamLead, context);
            if (!viewDecision.ok) {
                return res.status(viewDecision.statusCode).json({ message: viewDecision.message });
            }
        }

        // Find the document that contains the candidate to be deleted
        const updatedDocument = await CandidateModel.findOneAndUpdate(
            { "candidates._id": candidateId }, // Find the document containing the candidate
            { $pull: { candidates: { _id: candidateId } } }, // Remove the candidate from the array
            { new: true } // Return the updated document
        );

        if (updatedDocument) {
            res.status(200).json({ message: 'Candidate deleted successfully ✅' });
        } else {
            res.status(404).json({ message: 'Candidate not found' });
        }
    } catch (error) {
        res.status(500).json({ message: 'Error deleting candidate', error });
        console.log(error);
    }
});
// To get Cndidates Count For a Particular Requirments
app.get('/adminviewactions/:id', async (req, res) => {
    const { id } = req.params;

    if (!id) {
        return res.status(400).json({ error: 'ID is required' });
    }

    try {
        // Log the received ID to check
        console.log("Received ID:", id);

        // Find all documents with the given reqId
        const requirements = await CandidateModel.find({ reqId: id }).exec();
        let teamLeadOwnProfilesOnly = false;

        if (req.user?.role === 'TeamLead') {
            const teamLead = await NewUser.findById(req.user.id);
            const requirementRecord = await findRequirementByKey(id);
            const { level } = await resolveTeamLeadRequirementAccess(teamLead, requirementRecord);
            if (level === 'none') {
                return res.status(403).json({ message: 'You do not have access to this requirement.' });
            }
            teamLeadOwnProfilesOnly = level !== 'full';
        }

        // Log the fetched requirements to check if data is returned
        console.log("Requirements found:", requirements);

        if (requirements.length > 0) {
            // Aggregate only candidates with savedStatus "Uploaded" and status not in rejected statuses
            const allCandidates = requirements.flatMap(req => {
                // Log candidates to inspect their structure
                console.log("Candidates in requirement:", req.candidates);

                return req.candidates.filter(candidate => 
                    (!teamLeadOwnProfilesOnly || candidateOwnedByUser(candidate, req.recruiterId, req.user.id)) &&
                    candidate.savedStatus === 'Uploaded' && 
                    candidate.Status.every(statusObj => 
                        !['Client Rejected', 'L1 Rejected', 'L2 Rejected', 'Rejected', 'Declined'].includes(statusObj.Status)
                    )
                );
            });

            // Log the filtered candidates to see if any match
            console.log("Filtered candidates:", allCandidates);

            const candidateCount = allCandidates.length;
            res.json({ candidateCount, candidates: allCandidates });
        } else {
            res.status(404).json({ message: 'No requirement found for the given ID' });
        }
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch candidates', details: error });
    }
});

// To get Claimed Count
app.get('/api/requirements/:id/claimedByCount', async (req, res) => {
    try {
        const requirementId = req.params.id;
        const requirement = await NewRequirment.findById(requirementId);
             
        if (!requirement) {
            return res.status(404).json({ message: 'Requirement not found' });
        }

        const claimedByCount = requirement.claimedBy.length;

        res.status(200).json({ claimedByCount });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error });
        console.log(error)
    }
});
// To get Claimed users Data
app.get('/api/requirements/:id/claimedByDetails', async (req, res) => {
    try {
        const requirementId = req.params.id;
        const requirement = await NewRequirment.findById(requirementId);
        
        if (!requirement) {
            return res.status(404).json({ message: 'Requirement not found' });
        }

        // Extract user IDs from the claimedBy array
        const userIds = requirement.claimedBy.map(claim => claim.userId);

        // Find the user details for each userId
        const claimedUsers = await NewUser.find({ _id: { $in: userIds } });

        res.status(200).json({ claimedUsers });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error });
        console.log(error);
    }
});

app.get('/api/requirements/:id/rejected-candidates', async (req, res) => {
    try {
        const requirementId = req.params.id;
        let userId = req.query.userId || null;
        if (req.user?.role === 'TeamLead') {
            userId = req.user.id;
            const teamLead = await NewUser.findById(req.user.id);
            const requirement = await findRequirementByKey(requirementId);
            const { level } = await resolveTeamLeadRequirementAccess(teamLead, requirement);
            if (level === 'none') {
                return res.status(403).json({ message: 'You do not have access to this requirement.' });
            }
        }
        const candidateDocs = await findCandidateDocsForRequirementKey(requirementId);

        if (!candidateDocs.length) {
            return res.status(200).json({ total: 0, rows: [], scope: { userType: 'Admin', userId: null } });
        }

        const report = await getRejectedCandidatesReport(candidateDocs, userId);
        return res.status(200).json(report);
    } catch (error) {
        const statusCode = error.statusCode || 500;
        return res.status(statusCode).json({ message: error.message || 'Failed to fetch rejected candidates' });
    }
});

function serializeCandidateForResponse(candidate) {
  if (!candidate) return null;
  return serializeCandidateStatusHistory(candidate);
}

function serializeCandidateList(candidates = []) {
  if (!Array.isArray(candidates)) return [];
  return candidates
    .map((candidate) => serializeCandidateForResponse(candidate))
    .filter(Boolean);
}

async function buildRecruitersWithCandidatesForRequirement(requirements, reqId, options = {}) {
  const { ownerUserId = null, uploadedOnly = false } = options;
  const ownerId = ownerUserId ? String(ownerUserId) : null;

  const recruiterIdToCandidateCount = {};
  const recruiterIdToCandidates = {};

  requirements.forEach((requirement) => {
    const docRecruiterIds = Array.isArray(requirement.recruiterId) ? requirement.recruiterId : [];
    let candidates = requirement.candidates || [];
    if (uploadedOnly) {
      candidates = candidates.filter((candidate) => candidate.savedStatus === 'Uploaded');
    }

    candidates.forEach((candidate) => {
      if (ownerId && !candidateOwnedByUser(candidate, docRecruiterIds, ownerId)) {
        return;
      }

      const recruiterIds = ownerId
        ? [ownerId]
        : (Array.isArray(candidate.recruiterId) ? candidate.recruiterId.map(String) : []);

      recruiterIds.forEach((recruiterId) => {
        recruiterIdToCandidateCount[recruiterId] = (recruiterIdToCandidateCount[recruiterId] || 0) + 1;

        if (!recruiterIdToCandidates[recruiterId]) {
          recruiterIdToCandidates[recruiterId] = [];
        }
        recruiterIdToCandidates[recruiterId].push(
          serializeCandidateForResponse(candidate),
        );
      });
    });
  });

  const recruiterIds = Object.keys(recruiterIdToCandidateCount);
  if (recruiterIds.length === 0) {
    return null;
  }

  const recruitersDetails = await NewUser.find({ _id: { $in: recruiterIds } }).exec();
  if (recruitersDetails.length === 0) {
    return null;
  }

  return recruitersDetails.map((recruiter) => ({
    recruiter,
    candidateCount: recruiterIdToCandidateCount[recruiter._id.toString()],
    candidates: recruiterIdToCandidates[recruiter._id.toString()] || [],
    reqId,
  }));
}

// Get the number of candidates added by each recruiter for a specific reqId
app.get('/api/recruiters/:reqId', async (req, res) => {
    const { reqId } = req.params;

    if (!reqId) {
        return res.status(400).json({ error: 'reqId is required' });
    }

    try {
        const requirements = await findCandidateDocsForRequirementKey(reqId);

        if (requirements.length === 0) {
            return res.status(404).json({ message: 'Requirement(s) not found' });
        }

        const recruiterOptions = { uploadedOnly: true };
        if (req.user?.role === 'TeamLead') {
            const teamLead = await NewUser.findById(req.user.id);
            const requirement = await findRequirementByKey(reqId);
            const { level } = await resolveTeamLeadRequirementAccess(teamLead, requirement);
            if (level === 'none') {
                return res.status(403).json({ message: 'You do not have access to this requirement.' });
            }
            if (level !== 'full') {
                recruiterOptions.ownerUserId = String(teamLead._id);
            }
        }

        const recruitersWithCandidateCountAndDetails = await buildRecruitersWithCandidatesForRequirement(
          requirements,
          reqId,
          recruiterOptions,
        );

        if (!recruitersWithCandidateCountAndDetails) {
            return res.status(404).json({ message: 'No recruiters found for these requirements' });
        }

        res.status(200).json({ recruiters: recruitersWithCandidateCountAndDetails });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error });
        console.error('Server Error:', error);
    }
});

// Recruiter workbench: profiles for one requirement, scoped to the authenticated recruiter only
app.get('/userUploads/:reqId/:userId', async (req, res) => {
    const { reqId, userId: userIdParam } = req.params;

    if (!reqId) {
        return res.status(400).json({ error: 'reqId is required' });
    }

    const authenticatedUserId = req.user?.id ? String(req.user.id) : null;
    if (!authenticatedUserId) {
        return res.status(401).json({ status: 'Failed', msg: 'Authentication required.' });
    }
    if (userIdParam && String(userIdParam) !== authenticatedUserId) {
        return res.status(403).json({ message: 'You can only view your own uploaded profiles.' });
    }

    try {
        const requirements = await findCandidateDocsForRequirementKey(reqId);

        if (requirements.length === 0) {
            return res.status(404).json({ message: 'Requirement(s) not found' });
        }

        const recruitersWithCandidateCountAndDetails = await buildRecruitersWithCandidatesForRequirement(
          requirements,
          reqId,
          { ownerUserId: authenticatedUserId, uploadedOnly: false },
        );

        if (!recruitersWithCandidateCountAndDetails) {
            return res.status(404).json({ message: 'No recruiters found for these requirements' });
        }

        res.status(200).json({ recruiters: recruitersWithCandidateCountAndDetails });
    } catch (error) {
        res.status(500).json({ message: 'Server error', error });
        console.error('Server Error:', error);
    }
});

// Fetch candidates uploaded by a specific user for a particular requirement
// app.get('/userUploads/:reqId/:userId', async (req, res) => {
//     const { reqId, userId } = req.params;

//     if (!reqId || !userId) {
//         return res.status(400).json({ error: 'reqId and userId are required' });
//     }

//     try {
//         // Find the requirement by reqId
//         const requirement = await CandidateModel.findOne({ reqId }).exec();

//         if (!requirement) {
//             return res.status(404).json({ message: `No requirement found with reqId: ${reqId}` });
//         }

//         // Filter candidates uploaded by the specified user (recruiterId == userId)
//         const userCandidates = requirement.candidates.filter(candidate =>
//             candidate.recruiterId.includes(userId)
//         );

//         if (userCandidates.length === 0) {
//             return res.status(404).json({ message: `No candidates found uploaded by userId: ${userId}` });
//         }

//         res.status(200).json({
//             reqId,
//             userId,
//             candidates: userCandidates,
//         });
//     } catch (error) {
//         console.error('Server Error:', error);
//         res.status(500).json({ error: 'Internal server error' });
//     }
// });




// Define a route to get candidates by recruiter ID
app.get('/api/candidates', async (req, res) => {
    try {
        const { recruiterId, reqId } = req.query;
        // console.log('Fetching candidates with:', { recruiterId, reqId });

        if (!recruiterId || !reqId) {
            return res.status(400).json({ message: 'Recruiter ID and Requirement ID are required' });
        }

        if (req.user?.role === 'TeamLead') {
            const teamLead = await NewUser.findById(req.user.id);
            const requirement = await findRequirementByKey(reqId);
            const { level } = await resolveTeamLeadRequirementAccess(teamLead, requirement);
            if (level === 'none') {
                return res.status(403).json({ message: 'You do not have access to this requirement.' });
            }
            if (level !== 'full' && String(recruiterId) !== String(req.user.id)) {
                return res.status(403).json({ message: 'You do not have permission to view these source profiles.' });
            }
        }

        // Find candidates by recruiterId and reqId
        const candidatesData = await CandidateModel.find({
            recruiterId: recruiterId,
            reqId: reqId
        }).select('candidates -_id'); // Select only the candidates field and exclude _id

        // Extract only the candidates array from the result
        const candidates = candidatesData.map(doc => doc.candidates).flat();

        // Respond with the candidates data
        res.json(candidates);
    } catch (error) {
        console.error('Error fetching candidates:', error);
        res.status(500).json({ message: 'Internal Server Error' });
    }
});
// Get a specific candidate by ID
app.get('/candidate/:id', async (req, res) => {
    const candidateId = req.params.id;

    try {
        const mainEntry = await CandidateModel.findOne({
            'candidates._id': candidateId
        });

        if (!mainEntry) {
            return res.status(404).json({ message: 'Candidate not found' });
        }

        // Find the candidate within the Main document
        const candidate = mainEntry.candidates.id(candidateId);

        if (!candidate) {
            return res.status(404).json({ message: 'Candidate not found' });
        }

        const viewAccess = await canAuthenticatedUserViewSourceProfile(
            req.user?.id,
            req.user?.role,
            candidateId,
        );
        if (!viewAccess.ok) {
            return res.status(viewAccess.statusCode || 403).json({
                message: viewAccess.message || 'You do not have permission to view this source profile.',
            });
        }

        // Send the candidate data as a response
        res.json({
            ...serializeCandidateForResponse(candidate),
            canUpdateProfileStatus: viewAccess.canUpdateProfileStatus !== false,
        });
    } catch (err) {
        console.error('Error fetching candidate:', err);
        res.status(500).json({ message: 'Internal Server Error' });
    }
});
// Update candidate details
app.put('/candidates/:id', async (req, res) => {
    const candidateId = req.params.id;
    const updateData = req.body;

    try {
        // Find the candidate in the nested structure of MainSchema
        const mainDoc = await CandidateModel.findOne({ "candidates._id": candidateId });

        if (!mainDoc) {
            return res.status(404).json({ message: 'Candidate not found' });
        }

        // Find the index of the candidate in the candidates array
        const candidateIndex = mainDoc.candidates.findIndex(candidate => candidate._id.toString() === candidateId);

        if (candidateIndex === -1) {
            return res.status(404).json({ message: 'Candidate not found in the array' });
        }

        if (req.user?.role === 'TeamLead') {
            const teamLead = await NewUser.findById(req.user.id);
            const viewDecision = await authorizeTeamLeadProfileView(teamLead, {
                reqId: mainDoc.reqId,
                candidate: mainDoc.candidates[candidateIndex],
                docRecruiterIds: mainDoc.recruiterId,
            });
            if (!viewDecision.ok) {
                return res.status(viewDecision.statusCode).json({ message: viewDecision.message });
            }
        }

        const existingCandidate = mainDoc.candidates[candidateIndex];
        if (getLatestStatus(existingCandidate) !== 'No Action Taken') {
            return res.status(403).json({
                message: 'Candidate details can only be edited when status is No Action Taken. Resume and Ornnova profile can be updated from Source Profile Details.',
            });
        }

        if (Object.prototype.hasOwnProperty.call(updateData, 'lwd')) {
            updateData.lwd = String(updateData.lwd ?? '').trim();
        }

        delete updateData.updatedResumeOriginalName;
        delete updateData.ornnovaProfileOriginalName;

        // Update the candidate details
        mainDoc.candidates[candidateIndex] = { ...mainDoc.candidates[candidateIndex]._doc, ...updateData };

        // Save the updated MainSchema document
        await mainDoc.save();

        res.status(200).json(mainDoc.candidates[candidateIndex]);
    } catch (error) {
        console.error('Error updating candidate:', error);
        res.status(500).json({ message: 'Server error' });
    }
});
// Assig Client to User
app.post('/assignClient/:userId/:clientId', async (req, res) => {
    const { userId, clientId } = req.params;

    // Ensure clientId is in the correct format
    if (!isValidObjectId(clientId)) {
        return res.status(400).json({ status: 'error', msg: 'Invalid Client ID format.' });
    }

    if (!clientId) {
        return res.status(400).json({ status: 'error', msg: 'Client ID is required.' });
    }

    try {
        // Validate userId format
        if (!isValidObjectId(userId)) {
            return res.status(400).json({ status: 'error', msg: 'Invalid User ID format.' });
        }

        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: 'error', msg: 'User not found.' });
        }

        // Check if clientId is already in the Clients array
        if (!user.Clients.includes(clientId)) {
            user.Clients.push(clientId);
            await user.save();

            sendEmailSafely({
                from: process.env.EMAIL,
                to: user.Email,
                subject: 'Client Assigned To You',
                text: `Dear ${user.EmployeeName},\n\nA new client has been assigned to you.\n\n Check Here: https://ornnova.com/HR/`,
            });

            return res.json({ status: 'success', msg: 'Client assigned successfully ✅' });
        } else {
            return res.json({ status: 'error', msg: 'Client already assigned to this user 😊' });
        }
    } catch (error) {
        console.error('Error assigning client:', error);
        res.status(500).json({ status: 'error', msg: 'An error occurred while assigning the client.' });
    }
});
// Unassign Client from User
app.post('/unassignClient/:userId/:clientId', async (req, res) => {
    const { userId, clientId } = req.params;

    // Ensure clientId is in the correct format
    if (!isValidObjectId(clientId)) {
        return res.status(400).json({ status: 'error', msg: 'Invalid Client ID format.' });
    }

    if (!clientId) {
        return res.status(400).json({ status: 'error', msg: 'Client ID is required.' });
    }

    try {
        // Validate userId format
        if (!isValidObjectId(userId)) {
            return res.status(400).json({ status: 'error', msg: 'Invalid User ID format.' });
        }

        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: 'error', msg: 'User not found.' });
        }

        // Check if clientId is in the Clients array
        const clientIndex = user.Clients.indexOf(clientId);
        if (clientIndex !== -1) {
            // Remove clientId from the Clients array
            user.Clients.splice(clientIndex, 1);
            await user.save();
            res.json({ status: 'success', msg: 'Client unassigned successfully ✅' });
        } else {
            res.json({ status: 'error', msg: 'Client not assigned to this user 😊' });
        }
    } catch (error) {
        console.error('Error unassigning client:', error);
        res.status(500).json({ status: 'error', msg: 'An error occurred while unassigning the client.' });
    }
});

// Get TL Home Details
app.get('/TlHome/:id', async (req, res) => {
    try {
        const id = req.params.id;

        // Find the user by ID
        const userData = await NewUser.findById(id);

        if (!userData) {
            return res.status(404).json({ message: "User not found" });
        }

        // Fetch the client data using the IDs from the Team array
        const TeamData = await NewUser.find({
            _id: { $in: userData.Team },
            ...activeUserFilter,
        });

        // Respond with the user data and associated client data
        res.json({
            user: userData,
            Team: TeamData
        });
    } catch (err) {
        console.log(err);
        res.status(500).json({ message: "Server Error", error: err });
    }
});
// Get Team Client Details
app.get('/TlClients/:id', async (req, res) => {
    try {
        const id = req.params.id;

        // Find the user by ID
        const userData = await NewUser.findById(id);

        if (!userData) {
            return res.status(404).json({ message: "User not found" });
        }

        // Fetch the client data using the IDs from the Team array
        const ClientData = await NewClient.find({
            _id: { $in: userData.Clients }
        });

        // Respond with the user data and associated client data
        res.json({
            user: userData,
            Client: ClientData
        });
    } catch (err) {
        console.log(err);
        res.status(500).json({ message: "Server Error", error: err });
    }
});
// Assign Requirement to User
app.post('/assignReq/:userId/:requirementId', async (req, res) => {
    const { userId, requirementId } = req.params;

    // Ensure requirementId is in the correct format
    if (!isValidObjectId(requirementId)) {
        return res.status(400).json({ status: 'error', msg: 'Invalid Requirement ID format.' });
    }

    if (!requirementId) {
        return res.status(400).json({ status: 'error', msg: 'Requirement ID is required.' });
    }

    try {
        // Validate userId format
        if (!isValidObjectId(userId)) {
            return res.status(400).json({ status: 'error', msg: 'Invalid User ID format.' });
        }

        // Find the user by userId
        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: 'error', msg: 'User not found.' });
        }

        if (!isActiveUser(user)) {
            return res.status(400).json({ status: 'error', msg: 'Cannot assign requirements to an inactive user.' });
        }

        const requirement = await NewRequirment.findById(requirementId);
        if (!requirement) {
            return res.status(404).json({ status: 'error', msg: 'Requirement not found.' });
        }

        if (userHasRequirement(user, requirementId)) {
            return res.json({ status: 'error', msg: 'Requirement already assigned to this user 😊' });
        }

        const assigner = req.user?.id ? await NewUser.findById(req.user.id) : null;

        if (assigner?.UserType === 'TeamLead') {
            const assignerId = assigner._id.toString();
            const isCreator = getCreatedBy(requirement) === assignerId;
            const isAssignedClaimed = isUserAssignedToRequirement(assigner, requirementId)
              && hasUserClaimed(requirement, assignerId);

            if (!isCreator && !isAssignedClaimed) {
                return res.status(403).json({ status: 'error', msg: 'Team Lead must claim this requirement before assigning it to recruiters.' });
            }

            const teamIds = (assigner.Team || []).map((id) => id.toString());
            if (!teamIds.includes(userId.toString()) && user.UserType !== 'TeamLead') {
                return res.status(403).json({ status: 'error', msg: 'Team Lead can assign only to recruiters in their team.' });
            }
        }

        user.excludedRequirements = (user.excludedRequirements || []).filter(
            (id) => id.toString() !== requirementId.toString()
        );
        addRequirementToUserIfMissing(user, requirementId);
        const memberSync = appendAssignedMemberIfMissing(requirement, user, new Date());

        requirement.assignedBy = assigner?._id?.toString() || requirement.assignedBy || '';
        requirement.update = 'Old';
        if (!requirement.createdBy) {
            requirement.createdBy = getCreatedBy(requirement);
        }

        await requirement.save();
        try {
            await user.save();
        } catch (userSaveError) {
            if (memberSync.added) {
                requirement.assignedMembers = (requirement.assignedMembers || []).filter(
                    (member) => String(member.userId) !== String(userId)
                );
                await requirement.save();
            }
            throw userSaveError;
        }

        sendEmailSafely({
            from: process.env.EMAIL,
            to: user.Email,
            subject: 'Requirement Assigned To You',
            text: `Dear ${user.EmployeeName},\n\nA new requirement has been successfully assigned to you.\n\n Check Here: https://ornnova.com/HR/`,
        });

        return res.json({ status: 'success', msg: 'Requirement assigned successfully ✅' });
    } catch (error) {
        console.error('Error assigning requirement:', error);
        res.status(500).json({ status: 'error', msg: 'An error occurred while assigning the requirement.' });
    }
});
// Unassign Requirement from User

app.post('/unassignReq/:userId/:requirementId', async (req, res) => {
    const { userId, requirementId } = req.params;

    // Ensure requirementId is in the correct format
    if (!isValidObjectId(requirementId)) {
        return res.status(400).json({ status: 'error', msg: 'Invalid Requirement ID format.' });
    }

    if (!requirementId) {
        return res.status(400).json({ status: 'error', msg: 'Requirement ID is required.' });
    }

    try {
        // Validate userId format
        if (!isValidObjectId(userId)) {
            return res.status(400).json({ status: 'error', msg: 'Invalid User ID format.' });
        }

        // Find the user by userId
        const user = await NewUser.findById(userId);
        if (!user) {
            return res.status(404).json({ status: 'error', msg: 'User not found.' });
        }

        const actor = req.user?.id ? await NewUser.findById(req.user.id) : null;
        const reqIdStr = requirementId.toString();

        if (user.UserType === 'TeamLead') {
            if (!isAdminOrHrRole(actor?.UserType)) {
                return res.status(403).json({
                    status: 'error',
                    msg: 'Only Admin or HR can unassign requirements from Team Leads.',
                });
            }

            await excludeRequirementFromTeamLead(userId, requirementId);
            await removeUserUploadSetting(requirementId, userId);

            await NewRequirment.updateOne(
                { _id: requirementId },
                { $pull: { claimedBy: { userId } } }
            );

            return res.json({ status: 'success', msg: 'Requirement unassigned from Team Lead successfully ✅' });
        }

        // Check if the user is assigned to this requirement
        const requirementAssigned = (user.Requirements || []).some(
            (reqId) => reqId.toString() === reqIdStr
        );
        if (!requirementAssigned) {
            return res.status(400).json({
                status: 'error',
                msg: 'This user is not assigned to this requirement.',
            });
        }

        // Check if the user has uploaded any candidates for the specific requirement
        const requirement = await CandidateModel.findOne({
            reqId: requirementId,
            recruiterId: userId
        });

        if (requirement && requirement.candidates.length > 0) {
            return res.status(400).json({
                status: 'error',
                msg: "Cannot unassign this requirement as candidates are uploaded by this user.",
            });
        }

        // Remove the requirementId from the user's Requirements array
        user.Requirements = user.Requirements.filter(reqId => reqId.toString() !== requirementId);
        await user.save();

        await removeUserUploadSetting(requirementId, userId);

        // Update NewRequirement schema to remove userId from claimedBy field
        await NewRequirment.updateOne(
            { _id: requirementId },
            { $pull: { claimedBy: { userId } } }  // Pulls userId from claimedBy array
        );

        res.json({ status: 'success', msg: 'Requirement unassigned successfully ✅' });
    } catch (error) {
        console.error('Error unassigning requirement:', error);
        res.status(500).json({ status: 'error', msg: 'An error occurred while unassigning the requirement.' });
    }
});

// Get Total Count of the candidates

app.get('/getTeamRequirementsCount/:userId', async (req, res) => {
    const { userId } = req.params;

    try {
        // Step 1: Find the user by userId
        const user = await NewUser.findById(userId);

        if (!user) {
            return res.status(404).json({ status: "Error", msg: "User not found" });
        }

        // Step 2: Get the team members' IDs, including the user ID for comparison
        const teamMemberIds = [userId, ...(user.Team || [])];
        const activeMembers = await NewUser.find({
            _id: { $in: teamMemberIds },
            ...activeUserFilter,
        }).select('_id EmployeeName');
        const activeMemberIds = activeMembers.map((member) => member._id.toString());

        if (activeMemberIds.length === 0) {
            return res.status(404).json({ status: "Error", msg: "No active team members associated with this user" });
        }

        let profileAccess = null;
        let teamRequirements;
        if (user.UserType === 'TeamLead') {
            const visibleRequirements = await getRequirementsForTeamLead(user, { lean: true });
            const { clientNames } = await getTeamLeadClientContext(user);
            profileAccess = buildTeamLeadProfileAccess(user, visibleRequirements, clientNames);
            const reqIdValues = [...profileAccess.fullKeys, ...profileAccess.ownKeys];
            teamRequirements = reqIdValues.length
                ? await CandidateModel.find({ reqId: { $in: reqIdValues } })
                : [];
        } else {
            teamRequirements = await CandidateModel.find({
                recruiterId: { $in: activeMemberIds },
                reqId: { $in: user.Requirements },
            });
        }
       

        if (teamRequirements.length === 0) {
            return res.status(404).json({ status: "Error", msg: "No requirements found for user or team members" });
        }

        // Step 4: Initialize counters and arrays to store data
        let totalCandidatesCount = 0;
        let todaysCandidatesCount = 0;
        let totalCandidatesData = [];
        let todaysCandidatesData = [];
        let recruiterStats = []; // Array to hold stats for each recruiter

        const today = new Date();
        today.setHours(0, 0, 0, 0); // Set time to midnight for today's comparison

        const recruiterIdsToReport = new Set(activeMemberIds);
        if (profileAccess) {
            teamRequirements.forEach((doc) => {
                if (!profileAccess.fullKeys.has(String(doc.reqId || ''))) return;
                const uploaderIds = Array.isArray(doc.recruiterId)
                    ? doc.recruiterId.map(String)
                    : [String(doc.recruiterId || '')];
                uploaderIds.forEach((id) => {
                    if (id) recruiterIdsToReport.add(id);
                });
            });
        }

        // Step 5: Iterate through each team member (recruiter)
        for (const recruiterId of recruiterIdsToReport) {
            let recruiterTotalCandidates = 0;
            let recruiterTodaysCandidates = 0;
            let recruiterCandidatesData = [];
            let recruiterTodaysData = [];

            // Fetch recruiter details from NewUser schema
            const recruiterDetails = await NewUser.findById(recruiterId);

            if (!recruiterDetails) {
                continue; // Skip if recruiter is not found
            }

            // Filter requirements for the current recruiter
            const recruiterRequirements = teamRequirements.filter(req => req.recruiterId.toString() === recruiterId.toString());

            // Process each requirement for the recruiter
            recruiterRequirements.forEach(req => {
                req.candidates.forEach(candidate => {
                    if (profileAccess && !candidateRowVisibleToTeamLead({
                        reqId: req.reqId,
                        candidate,
                        recruiterIds: Array.isArray(req.recruiterId)
                            ? req.recruiterId.map(String)
                            : [String(req.recruiterId || '')],
                    }, profileAccess)) {
                        return;
                    }
                    // Only include candidates with savedStatus as "Uploaded"
                    if (candidate.savedStatus === "Uploaded") {
                        recruiterTotalCandidates++; // Increment recruiter's total candidates count
                        totalCandidatesCount++; // Increment total for all recruiters
                        recruiterCandidatesData.push(candidate); // Collect recruiter's candidate data
                        totalCandidatesData.push(candidate); // Collect all candidate data

                        // Check if candidate was uploaded today
                        const uploadedOn = new Date(candidate.uploadedOn);
                        if (uploadedOn >= today) {
                            recruiterTodaysCandidates++; // Increment recruiter's today's candidates count
                            todaysCandidatesCount++; // Increment today's total count
                            recruiterTodaysData.push(candidate); // Collect recruiter's today's data
                            todaysCandidatesData.push(candidate); // Collect today's total data
                        }
                    }
                });
            });

            // Add this recruiter's stats to the recruiterStats array
            recruiterStats.push({
                recruiterId: recruiterDetails._id,
                recruiterCode: recruiterDetails.EmpCode,
                recruiterName: recruiterDetails.EmployeeName, // Add recruiter name
                recruiterEmail: recruiterDetails.Email,       // Add recruiter email
                totalCandidates: recruiterTotalCandidates,
                todaysCandidates: recruiterTodaysCandidates,
                totalCandidatesData: recruiterCandidatesData,  // Candidate data for this recruiter
                todaysCandidatesData: recruiterTodaysData      // Today's candidate data for this recruiter
            });
        }

        // Step 6: Send the response with total, today's counts, candidate data, and recruiter stats
        res.json({
            status: "Success",
            totalCandidates: totalCandidatesCount,
            todaysCandidates: todaysCandidatesCount,
            totalCandidatesData: serializeCandidateList(totalCandidatesData),
            todaysCandidatesData: serializeCandidateList(todaysCandidatesData),
            recruiterStats: recruiterStats.map((item) => ({
                ...item,
                totalCandidatesData: serializeCandidateList(item.totalCandidatesData),
                todaysCandidatesData: serializeCandidateList(item.todaysCandidatesData),
            })),
        });

    } catch (err) {
        console.error(err);
        res.status(500).json({ status: "Error", msg: err.message });
    }
});


// app.get('/getRequirementsCandidatesCount/:recruiterId/:userId', async (req, res) => {
//     const { recruiterId } = req.params;

//     try {
//         // Step 1: Fetch all requirements related to the recruiter
//         const recruiterRequirements = await CandidateModel.find({
//             recruiterId: recruiterId
//         });

//         if (recruiterRequirements.length === 0) {
//             return res.status(404).json({ status: "Error", msg: "No requirements found for this recruiter" });
//         }

//         // Step 2: Collect reqIds from the recruiterRequirements
//         const reqIds = recruiterRequirements.map(req => req.reqId);

//         // Step 3: Fetch requirement details using reqIds
//         const requirements = await NewRequirment.find({
//             _id: { $in: reqIds } // Convert string ids to ObjectId
//         });

//         // Step 4: Create a map to store candidate counts for each reqId
//         const reqIdToCandidateCount = {};

//         // Populate the candidate counts, only counting candidates with savedStatus as "Uploaded"
//         recruiterRequirements.forEach(req => {
//             const uploadedCandidatesCount = req.candidates.filter(candidate => candidate.savedStatus === "Uploaded").length;
//             if (reqIdToCandidateCount[req.reqId]) {
//                 reqIdToCandidateCount[req.reqId] += uploadedCandidatesCount;
//             } else {
//                 reqIdToCandidateCount[req.reqId] = uploadedCandidatesCount;
//             }
//         });

//         // Step 5: Attach candidate counts to the requirement details
//         const requirementsWithCounts = requirements.map(req => ({
//             ...req.toObject(),
//             candidateCount: reqIdToCandidateCount[req._id.toString()] || 0
//         }));

//         // Step 6: Send the response with the requirements and candidate counts
//         res.json({
//             status: "Success",
//             requirements: requirementsWithCounts
//         });
//     } catch (err) {
//         console.error(err);
//         res.status(500).json({ status: "Error", msg: err.message });
//     }
// }); 

app.get('/getRequirementsCandidatesCount/:recruiterId/:userId', async (req, res) => {
    const { recruiterId, userId } = req.params;

    try {
        // Step 1: Fetch user data from NewUser schema to get the user's requirements
        const userData = await NewUser.findOne({ _id: userId });

        // Step 2: Fetch recruiter data from NewUser schema to get the recruiter's requirements
        const recruiterData = await NewUser.findOne({ _id: recruiterId });

        // Check if both user and recruiter data are found
        if (!userData || !recruiterData) {
            return res.status(404).json({ status: "Error", msg: "User or recruiter not found" });
        }

        // Step 3: Get both the user's and recruiter's Requirements
        const userRequirements = userData.Requirements;
        const recruiterRequirements = recruiterData.Requirements;

        // Step 4: Find the common requirements by comparing the reqIds in both arrays
        const commonRequirements = userRequirements.filter(userReq => {
            return recruiterRequirements.some(recruiterReq => recruiterReq._id.toString() === userReq._id.toString());
        });

        // If no matching requirements are found
        if (commonRequirements.length === 0) {
            return res.status(404).json({ status: "Error", msg: "No common requirements found for the user and recruiter" });
        }

        // Step 5: Fetch the full details of the common requirements using their reqIds
        const reqIds = commonRequirements.map(req => req._id);
        const requirements = await NewRequirment.find({
            _id: { $in: reqIds } // Find requirements with matching _id in the reqIds
        });

        let visibleRequirements = requirements;
        if (userData.UserType === 'TeamLead') {
            const { clientNames } = await getTeamLeadClientContext(userData);
            visibleRequirements = requirements.filter((requirement) => {
                const level = classifyTeamLeadRequirement(userData, requirement, clientNames);
                if (level === 'none') return false;
                if (level !== 'full' && String(recruiterId) !== String(userData._id)) return false;
                return true;
            });
        }

        if (!visibleRequirements.length) {
            return res.status(404).json({ status: "Error", msg: "No common requirements found for the user and recruiter" });
        }

        // Step 6: For each requirement, calculate the candidate count based on the length of the candidates array
        const requirementsWithCandidateCount = await Promise.all(visibleRequirements.map(async (req) => {
            // Find the specific requirement in the recruiterData
            const recruiterReq = recruiterRequirements.find(rReq => rReq._id.toString() === req._id.toString());

            // Query the CandidateModel to find the number of candidates for each requirement and recruiter
            const candidateData = await CandidateModel.findOne({
                reqId: req._id,
                recruiterId: recruiterId
            });

            // If candidate data exists, filter the candidates whose savedStatus is "Uploaded" and get the count
            const uploadedCandidatesCount = candidateData && Array.isArray(candidateData.candidates)
                ? candidateData.candidates.filter(candidate => candidate.savedStatus === "Uploaded").length
                : 0;

            return {
                ...req.toObject(),
                candidateCount: uploadedCandidatesCount
            };
        }));

        // Step 7: Send the response with the matching requirements and candidate counts
        res.json({
            status: "Success",
            requirements: requirementsWithCandidateCount
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ status: "Error", msg: err.message });
    }
});


app.get('/requirementDetailsWithAssignedUsers/:userId', async (req, res) => {
    const userId = req.params.userId;

    try {
        // Step 1: Find the user
        const user = await NewUser.findById(userId);
        if (!user) {
            return res.status(404).json({ message: "User not found" });
        }

        const teamIds = user.Team || [];
        const teamUsers = await NewUser.find({ _id: { $in: teamIds }, ...activeUserFilter });
        const activeTeamIds = teamUsers.map((teamUser) => teamUser._id);
        const scope = req.query.scope || 'all';
        const allRequirements = await getTeamLeadRequirementsByScope(user, {
          scope,
          withSource: true,
          lean: true,
        });

        if (!allRequirements.length) {
            return res.json([]);
        }

        const clientContext = user.UserType === 'TeamLead'
            ? await getTeamLeadClientContext(user)
            : { clientNames: [] };

        // Get today's date in UTC
        const today = new Date();
        today.setUTCHours(0, 0, 0, 0); // Start of today
        const tomorrow = new Date(today);
        tomorrow.setUTCDate(today.getUTCDate() + 1); // Start of the next day

        // Step 5: Gather requirement details
        const requirementDetailsWithUsernames = await Promise.all(
            allRequirements.map(async (requirement) => {
                const requirementId = requirement._id;

                // Get users assigned to this requirement from team
                const assignedUsersForThisRequirement = teamUsers.filter((teamUser) =>
                    (teamUser.Requirements || []).some(
                        (reqId) => reqId.toString() === requirementId.toString()
                    )
                );

                const usernamesForThisRequirement = assignedUsersForThisRequirement.map(user => user.EmployeeName);
                const userCountForThisRequirement = assignedUsersForThisRequirement.length;

                const accessLevel = user.UserType === 'TeamLead'
                    ? classifyTeamLeadRequirement(user, requirement, clientContext.clientNames)
                    : 'team';
                const canUpdateProfileStatus = user.UserType !== 'TeamLead' || accessLevel === 'full';
                let candidateQuery = {
                    reqId: requirementId,
                    recruiterId: {
                        $in: [...activeTeamIds, userId],
                    },
                };
                if (user.UserType === 'TeamLead' && accessLevel === 'full') {
                    candidateQuery = { reqId: requirementId };
                } else if (user.UserType === 'TeamLead') {
                    candidateQuery = { reqId: requirementId, recruiterId: userId };
                }

                // Step 6: Get candidate details with savedStatus filter applied only where needed
                const requirementWithCandidates = await CandidateModel.find(candidateQuery)
                    .select('candidates reqId recruiterId');

                // All user candidates regardless of savedStatus
                const totalUserCandidatesDetails = requirementWithCandidates ? requirementWithCandidates.flatMap(req =>
                    req.candidates.filter(candidate => req.recruiterId.toString() === userId)
                ) : [];
                const totalUserCandidatesCount = totalUserCandidatesDetails.length;

                // Filtered user and team candidates — active uploaded only (excludes rejected)
                const userCandidates = totalUserCandidatesDetails.filter(isActiveCandidate);

                const teamCandidates = requirementWithCandidates ? requirementWithCandidates.flatMap(req =>
                    req.candidates.filter(candidate =>
                        activeTeamIds.some((teamId) => teamId.toString() === req.recruiterId.toString())
                        && isActiveCandidate(candidate)
                    )
                ) : [];

                const knownUploaderIds = new Set([String(userId), ...activeTeamIds.map((teamId) => String(teamId))]);
                const otherCandidates = accessLevel === 'full' && requirementWithCandidates
                    ? requirementWithCandidates.flatMap((req) => {
                        const uploaderIds = Array.isArray(req.recruiterId)
                            ? req.recruiterId.map(String)
                            : [String(req.recruiterId || '')];
                        if (uploaderIds.some((id) => knownUploaderIds.has(id))) return [];
                        return (req.candidates || []).filter(isActiveCandidate);
                    })
                    : [];

                // Active upload counts only
                const totalCandidateCount = userCandidates.length + teamCandidates.length + otherCandidates.length;

                // Filter for today's active candidates for both user and team
                const todayUserCandidates = userCandidates.filter(candidate => {
                    const uploadedOnDate = new Date(candidate.uploadedOn);
                    return uploadedOnDate >= today && uploadedOnDate < tomorrow;
                });

                const todayTeamCandidates = teamCandidates.filter(candidate => {
                    const uploadedOnDate = new Date(candidate.uploadedOn);
                    return uploadedOnDate >= today && uploadedOnDate < tomorrow;
                });

                const todayOtherCandidates = otherCandidates.filter(candidate => {
                    const uploadedOnDate = new Date(candidate.uploadedOn);
                    return uploadedOnDate >= today && uploadedOnDate < tomorrow;
                });

                const todayCandidateCount = todayUserCandidates.length + todayTeamCandidates.length + todayOtherCandidates.length;

                // Combine active user and team candidates
                const totalCandidatesDetails = [...userCandidates, ...teamCandidates, ...otherCandidates];
                const allUploadedCandidatesDetails = requirementWithCandidates ? requirementWithCandidates.flatMap(req =>
                    req.candidates.filter((candidate) => candidate.savedStatus === 'Uploaded')
                ) : [];
                const rejectedCandidatesCount = allUploadedCandidatesDetails.filter((candidate) =>
                    isRejectedStatus(getLatestStatus(candidate))
                ).length;

                // Combine today's user and team candidates
                const combinedTodayCandidates = [...todayUserCandidates, ...todayTeamCandidates, ...todayOtherCandidates];

                // Step 9: Return the details
                const enrichedRequirement = await enrichRequirementWorkflow(requirement, user);

                return {
                    canUpdateProfileStatus,
                    requirementDetails: enrichedRequirement,
                    creatorName: requirement.creatorName,
                    creatorUserType: requirement.creatorUserType,
                    requirementSource: requirement.creatorName || requirement.requirementSource || '—',
                    userCount: userCountForThisRequirement,
                    assignedUsernames: usernamesForThisRequirement,
                    totalCandidateCount: totalCandidateCount,
                    todayCandidateCount: todayCandidateCount,
                    userCandidatesCount: userCandidates.length,
                    teamCandidatesCount: teamCandidates.length + otherCandidates.length,
                    userActiveCandidatesDetails: serializeCandidateList(userCandidates),
                    todayUserCandidates: serializeCandidateList(todayUserCandidates),
                    todayTeamCandidates: serializeCandidateList([...todayTeamCandidates, ...todayOtherCandidates]),
                    totalUserCandidatesDetails: serializeCandidateList(totalUserCandidatesDetails),
                    totalUserCandidatesCount: totalUserCandidatesCount,
                    totalTeamCandidatesDetails: serializeCandidateList([...teamCandidates, ...otherCandidates]),
                    totalCandidatesDetails: serializeCandidateList(totalCandidatesDetails),
                    rejectedCandidatesCount,
                    combinedTodayCandidates: serializeCandidateList(combinedTodayCandidates),
                };
            })
        );

        res.json(requirementDetailsWithUsernames);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Server Error", error });
    }
});


app.delete('/deleteRequirement/:regId', async (req, res) => {
    const regId = req.params.regId;

    try {
        const requirement = await NewRequirment.findById(regId);
        if (!requirement) {
            return res.status(404).json({ message: "Requirement not found" });
        }

        const actorId = req.user?.id || req.query.userId;
        const actor = actorId ? await NewUser.findById(actorId) : null;
        if (!actor || !(await canUserEditRequirement(actor, requirement))) {
            return res.status(403).json({ message: 'You do not have permission to delete this requirement.' });
        }

        const deletedRequirement = await NewRequirment.findOneAndDelete({ _id: regId });
        const deletedCandidates = await CandidateModel.deleteMany({ reqId: regId });

        res.status(200).json({
            message: "Requirement and associated candidates deleted successfully",
            deletedRequirement,
            deletedCandidates: deletedCandidates.deletedCount
        });
    } catch (error) {
        console.error("Error deleting requirement and candidates:", error);
        res.status(500).json({ message: "Server error", error });
    }
});

// PUT endpoint to update a requirement
app.put('/editRequirement/:id', jdPdfUpload.single('jdPdf'), async (req, res) => {
    const { id } = req.params;
    const updateData = { ...req.body };
    delete updateData.id;
    delete updateData._id;
    delete updateData.workflow;
    delete updateData.currentClaimedBy;
    delete updateData.claimedBy;
    delete updateData.jdPdf;
    delete updateData.jdPdfOriginalName;

    try {
        const requirement = await NewRequirment.findById(id);
        if (!requirement) {
            if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
            return res.status(404).json({ message: 'Requirement not found' });
        }

        const actorId = req.user?.id || updateData.uploadedBy;
        const actor = actorId ? await NewUser.findById(actorId) : null;
        if (!actor || !(await canUserEditRequirement(actor, requirement))) {
            if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
            return res.status(403).json({ message: 'You do not have permission to edit this requirement.' });
        }

        const assessmentValidation = validateAssessments(updateData.assessments);
        if (!assessmentValidation.ok) {
            if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
            return res.status(400).json({ message: assessmentValidation.message });
        }
        updateData.assessments = assessmentValidation.assessments;

        if (req.file) {
            deleteJdFileIfExists(requirement.jdPdf);
            updateData.jdPdf = buildJdPublicPath(req.file);
            updateData.jdPdfOriginalName = req.file.originalname;
        }

        if (Object.prototype.hasOwnProperty.call(req.body, 'assignedMembers')) {
            updateData.assignedMembers = normalizeAssignedMembers(updateData.assignedMembers);
        } else {
            delete updateData.assignedMembers;
        }

        const uploadSettingsUpdate = applyUserUploadSettingsToUpdate(updateData, req.body);
        if (!uploadSettingsUpdate.ok) {
            if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
            return res.status(400).json({ message: uploadSettingsUpdate.message });
        }

        if (!isAdminOrHrRole(actor.UserType)) {
            delete updateData.priority;
        } else if (Object.prototype.hasOwnProperty.call(updateData, 'priority')) {
            const normalizedPriority = normalizeRequirementPriority(updateData.priority);
            if (normalizedPriority === undefined) {
                if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
                return res.status(400).json({ message: 'Invalid priority. Allowed: null, 1, 2, 3, 4, 5.' });
            }
            updateData.priority = normalizedPriority;
        }

        const nextRequirementType = updateData.requirementtype ?? updateData.requirmentType;
        if (nextRequirementType !== undefined) {
            const normalizedType = normalizeRequirementType(nextRequirementType);
            updateData.requirementtype = normalizedType;
            delete updateData.requirmentType;
            const reopenedUploadedDate = getUploadedDateOnReopen(requirement.requirementtype, normalizedType);
            if (reopenedUploadedDate) {
                updateData.uploadedDate = reopenedUploadedDate;
            }
        }

        await resolveRequirementClientUpdate(updateData);

        const updatedRequirement = await NewRequirment.findByIdAndUpdate(id, updateData, {
            new: true,
            runValidators: true,
        });

        const enrichedRequirement = await enrichRequirementWithClientName(updatedRequirement);
        res.status(200).json(enrichedRequirement);
    } catch (error) {
        if (req.file) deleteJdFileIfExists(buildJdPublicPath(req.file));
        console.error('Error updating requirement:', error);
        res.status(500).json({ message: error.message || 'Server error', error: error.message });
    }
});

app.get('/api/requirements/:id/jd', async (req, res) => {
    const { id } = req.params;

    try {
        const requirement = await NewRequirment.findById(id);
        if (!requirement || !requirement.jdPdf) {
            return res.status(404).json({ message: 'JD PDF not found for this requirement.' });
        }

        const actorId = req.user?.id || req.query.userId;
        const actor = actorId ? await NewUser.findById(actorId) : null;
        if (!actor) {
            return res.status(403).json({ message: 'You do not have access to this JD PDF.' });
        }
        if (actor.UserType === 'TeamLead' && !(await userCanAccessRequirement(actor, requirement))) {
            return res.status(403).json({ message: 'You do not have access to this JD PDF.' });
        }

        const absolutePath = resolveJdAbsolutePath(requirement.jdPdf);
        if (!absolutePath || !fs.existsSync(absolutePath)) {
            return res.status(404).json({ message: 'JD PDF file is missing on the server.' });
        }

        const fileName = requirement.jdPdfOriginalName || `JD-${requirement.regId || id}.pdf`;
        const disposition = req.query.download === '1' ? 'attachment' : 'inline';
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `${disposition}; filename="${fileName.replace(/"/g, '')}"`);
        return res.sendFile(absolutePath);
    } catch (error) {
        console.error('Error serving JD PDF:', error);
        return res.status(500).json({ message: 'Unable to open JD PDF.' });
    }
});

// Update candidate status using only the candidate ID
app.put('/updatestatus/:candidateId', async (req, res) => {
    const candidateId = req.params.candidateId;
    const { status, interviewDate, interviewTime, remark, updatedBy } = req.body;
    const statusToPersist = status;

    if (!status) {
        return res.status(400).json({ message: 'Status is required' });
    }

    const HR_FOLLOW_UP_STATUS_UPDATES = new Set([
        'Offer Released',
        'Offer Accepted',
        'Onboard Confirmation',
        'Joined',
        'Candidate Declined',
    ]);
    if (req.user?.role === 'HR' && !HR_FOLLOW_UP_STATUS_UPDATES.has(status)) {
        return res.status(403).json({
            message: 'HR can update only Offer Released, Offer Accepted, Onboard Confirmation, Joined, and Candidate Declined.',
        });
    }

    if (req.user?.role === 'TeamLead') {
        const teamLead = await NewUser.findById(req.user.id);
        const context = await loadCandidateDocumentContext(candidateId);
        if (context.error) {
            return res.status(context.error.statusCode).json({ message: context.error.message });
        }
        const statusDecision = await authorizeTeamLeadProfileStatusUpdate(teamLead, context);
        if (!statusDecision.ok) {
            return res.status(statusDecision.statusCode).json({ message: statusDecision.message });
        }
    }

    try {
        const result = await appendCandidateStatusHistory({
            candidateId,
            status: statusToPersist,
            remark,
            interviewDate,
            interviewTime,
            rejectionActorId: updatedBy,
            notificationActorId: req.user?.id || updatedBy,
        });
        let offerId = '';
        if (req.user?.role === 'HR' && HR_FOLLOW_UP_STATUS_UPDATES.has(statusToPersist)) {
            try {
                const ensured = await offerWorkflowService.ensureOfferForHrManualStatus({
                    tokenUser: {
                        id: req.user.id,
                        role: req.user.role,
                        name: req.user.name || '',
                    },
                    candidateSubdocumentId: candidateId,
                    status: statusToPersist,
                });
                offerId = ensured?.offerId || '';
            } catch (offerError) {
                console.error('HR manual status offer ensure failed:', offerError);
            }
        }
        res.status(200).json({
            message: 'Status updated successfully ✅',
            candidateId: String(candidateId),
            status: statusToPersist,
            ...(offerId ? { offerId } : {}),
            candidate: serializeCandidateForResponse(result.candidate),
            mainDocument: result.mainDocument,
        });
    } catch (error) {
        if (error instanceof CandidateStatusUpdateError) {
            const statusCode = error.code === 'CANDIDATE_NOT_FOUND' ? 404 : 400;
            return res.status(statusCode).json({ message: error.message });
        }
        console.error('Error updating status:', error);
        res.status(500).json({ message: 'Server error', error: error.message });
    }
});

app.post('/api/candidates/:candidateId/status/:statusEntryId/remarks', asyncHandler(async (req, res) => {
    const { candidateId, statusEntryId } = req.params;
    const { remark } = req.body;

    if (!isValidObjectId(candidateId) || !isValidObjectId(statusEntryId)) {
        return res.status(400).json({ message: 'Invalid candidate or status entry id.' });
    }

    const trimmedRemark = String(remark || '').trim();
    if (!trimmedRemark) {
        return res.status(400).json({ message: 'Remark is required.' });
    }

    const mainDocument = await CandidateModel.findOne({ 'candidates._id': candidateId });
    if (!mainDocument) {
        return res.status(404).json({ message: 'Candidate not found.' });
    }

    const candidate = mainDocument.candidates.id(candidateId);
    if (!candidate) {
        return res.status(404).json({ message: 'Candidate not found.' });
    }

    const statusEntry = candidate.Status.id(statusEntryId);
    if (!statusEntry) {
        return res.status(404).json({ message: 'Status history entry not found.' });
    }

    if (req.user?.role === 'TeamLead') {
        const teamLead = await NewUser.findById(req.user.id);
        const statusDecision = await authorizeTeamLeadProfileStatusUpdate(teamLead, {
            reqId: mainDocument.reqId,
            candidate,
            docRecruiterIds: mainDocument.recruiterId,
        });
        if (!statusDecision.ok) {
            return res.status(statusDecision.statusCode).json({ message: statusDecision.message });
        }
    }

    const latestStatusEntry = getLatestStatusEntry(
      Array.isArray(candidate.Status) ? candidate.Status : []
    );
    if (!latestStatusEntry || String(latestStatusEntry._id) !== String(statusEntryId)) {
        return res.status(400).json({ message: 'Remarks can only be added to the current status.' });
    }

    const appendResult = appendRemarkToStatusEntry(statusEntry, trimmedRemark);
    if (!appendResult.ok) {
        return res.status(400).json({ message: appendResult.message });
    }

    await mainDocument.save();

    const updatedCandidate = mainDocument.candidates.id(candidateId);
    const updatedStatusEntry = updatedCandidate.Status.id(statusEntryId);

    res.status(200).json({
        message: 'Remark added successfully ✅',
        candidateId: String(candidateId),
        statusEntryId: String(statusEntryId),
        statusEntry: serializeStatusEntry(updatedStatusEntry),
        candidate: serializeCandidateForResponse(updatedCandidate),
    });
}));

// Requirments in Admin 
app.get('/admingetrequirements', async (req, res) => {
    try {
        const [requirements, allUsers, allCandidateDocs] = await Promise.all([
            NewRequirment.find(),
            NewUser.find(),
            CandidateModel.find(),
        ]);

        const requirementsWithClientNames = await enrichRequirementsWithClientNames(requirements);
        const creatorInfoMap = buildCreatorInfoMap(allUsers);

        const enrichedRequirements = requirementsWithClientNames.map((requirement) => {
            const clientId = requirement.clientId;
            const reqId = requirement._id.toString();

            const users = allUsers.filter((user) =>
                (user.Requirements || []).some((id) => id.toString() === reqId)
            );

            const reqIdValues = buildCandidateReqIdValues(reqId, requirement);
            const relatedDocuments = allCandidateDocs.filter((doc) =>
                reqIdValues.includes(String(doc?.reqId || '').trim())
            );
            const candidateSummary = summarizeRequirementCandidates(relatedDocuments);
            const creatorId = getRequirementCreatorId(requirement);
            const creatorInfo = creatorInfoMap[creatorId] || { name: '—', userType: '' };

            return {
                ...(requirement.toObject ? requirement.toObject() : requirement),
                creatorName: creatorInfo.name,
                creatorUserType: creatorInfo.userType,
                requirementSource: creatorInfo.name,
                userCount: users.length,
                userDetails: users,
                uploadedCandidates: candidateSummary.uploadedCandidates,
                uploadedCandidatesCount: candidateSummary.uploadedCandidatesCount,
                activeCandidatesCount: candidateSummary.activeCandidatesCount,
                noactionCandidates: candidateSummary.noactionCandidates,
                noactionCandidatesCount: candidateSummary.noactionCandidatesCount,
                actionTakenCandidatesCount: candidateSummary.actionTakenCandidatesCount,
                rejectedCandidatesCount: candidateSummary.rejectedCandidatesCount,
                claimStatus: requirement.claimStatus || ((requirement.claimedBy || []).length ? 'Claimed' : 'Assigned'),
            };
        });

        res.json(enrichedRequirements);
    } catch (err) {
        res.status(500).json({ status: "Error", msg: err.message });
    }
});

// Users Data of Requirment
app.get('/admingetrequirements/:id', async (req, res) => {
    try {
        const { id } = req.params;

        // Fetch the specific requirement by ID
        const requirement = await NewRequirment.findById(id);

        if (!requirement) {
            return res.status(404).json({ status: "Error", msg: "Requirement not found" });
        }

        const reqId = requirement._id;

        // Assigned users = users directly assigned to this requirement
        const users = await NewUser.find({
            UserType: { $in: ['User', 'TeamLead'] },
            Requirements: reqId,
        });

        const userDetails = users.map((user) => ({
            _id: user._id,
            name: user.EmployeeName,
            email: user.Email,
            userType: user.UserType,
            ...computeUploadDisplayState(requirement, user._id, true),
        }));

        const requirementWithClientName = await enrichRequirementWithClientName(requirement);

        // Create an enriched response with requirement details and user data
        const enrichedRequirement = {
            ...requirementWithClientName,
            userDetails // Add the filtered user details
        };

        // Send the enriched requirement data as a response
        res.json(enrichedRequirement);
    } catch (err) {
        console.error('Server error:', err.message); // Log the error for debugging
        res.status(500).json({ status: "Error", msg: err.message });
    }
});

app.get('/remainingusers/:id', async (req, res) => {
    try {
        const { id } = req.params;

        if (!isValidObjectId(id)) {
            return res.status(400).json({ status: "Error", msg: "Invalid requirement ID" });
        }

        // Fetch the specific requirement by ID
        const requirement = await NewRequirment.findById(id);

        if (!requirement) {
            return res.status(404).json({ status: "Error", msg: "Requirement not found" });
        }

        // Get the clientId and reqId from the requirement
        const clientId = requirement.clientId;
        const reqId = requirement._id; // Assuming this is the reqId

        // Find users who are not already assigned to this requirement
        const remainingUsers = await NewUser.find({
            Requirements: { $nin: [reqId] },
            UserType: { $in: ['User', 'TeamLead'] },
            ...activeUserFilter,
        });

        // Map user details for the filtered remaining users
        const remainingUserDetails = remainingUsers.map(user => ({
            _id: user._id,
            name: user.EmployeeName,
            email: user.Email,
            userType: user.UserType
        }));

        // Send the remaining user data as a response
        res.json(remainingUserDetails);
    } catch (err) {
        console.error('Server error:', err.message); // Log the error for debugging
        res.status(500).json({ status: "Error", msg: err.message });
    }
});

// Phase 1 — Admin analytics (read-only)
app.get('/api/admin/analytics', asyncHandler(async (req, res) => {
    const { from, to, recruiterId, teamLeadId, statsFrom, statsTo } = req.query;
    const data = await getAdminAnalytics({
        fromDate: from || '',
        toDate: to || '',
        recruiterId: recruiterId || '',
        teamLeadId: teamLeadId || '',
        statsFromDate: statsFrom || '',
        statsToDate: statsTo || '',
    });
    res.json(data);
}));

app.get('/api/admin/source-profiles', authorizeRoles('Admin'), asyncHandler(async (req, res) => {
    const { from, to } = req.query;
    const data = await getAdminSourceProfiles({
        fromDate: from || '',
        toDate: to || '',
    });
    res.json(data);
}));

app.get('/api/teamlead/source-profiles', authorizeRoles('TeamLead'), asyncHandler(async (req, res) => {
    const data = await listTeamLeadSourceProfiles({
        actorId: req.user?.id,
        fromDate: req.query.from || '',
        toDate: req.query.to || '',
    });

    if (data.status === 'Error') {
        return res.status(data.statusCode || 400).json(data);
    }

    res.json(data);
}));

app.get('/api/source-profiles/search', authorizeRoles('Admin', 'TeamLead', 'User', 'HR'), asyncHandler(async (req, res) => {
    const data = await searchDashboardSourceProfiles({
        actorId: req.user?.id,
        actorRole: req.user?.role,
        name: req.query.q || req.query.name || '',
    });

    if (data.status === 'Error') {
        return res.status(data.statusCode || 400).json(data);
    }

    res.json(data);
}));

app.get('/api/admin/recruiter-tl-requirement-details', authorizeRoles('Admin'), asyncHandler(async (req, res) => {
    const { startDate, endDate, employeeId } = req.query;
    const data = await getRecruiterTlRequirementDetails({
        startDate: startDate || '',
        endDate: endDate || '',
        employeeId: employeeId ? String(employeeId).trim() : '',
    });

    if (data.status === 'Error') {
        const statusCode = data.msg === 'Employee not found.' || data.msg === 'Invalid employee.' ? 404 : 400;
        return res.status(statusCode).json(data);
    }

    res.json(data);
}));

app.get('/api/admin/employee-work-summary', authorizeRoles('Admin'), asyncHandler(async (req, res) => {
    const { startDate, endDate, employeeId, metric } = req.query;
    const data = await getEmployeeWorkSummary({
        startDate: startDate || '',
        endDate: endDate || '',
        employeeId: employeeId ? String(employeeId).trim() : '',
        metric: metric ? String(metric).trim() : '',
    });

    if (data.status === 'Error') {
        const statusCode = data.msg === 'Employee not found.' || data.msg === 'Invalid employee.' ? 404 : 400;
        return res.status(statusCode).json(data);
    }

    res.json(data);
}));

app.get('/api/admin/requirements/:id/funnel', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const [requirements, candidateDocs, users] = await Promise.all([
        NewRequirment.find().lean(),
        CandidateModel.find().lean(),
        NewUser.find({ UserType: { $in: ['User', 'TeamLead'] } }).lean(),
    ]);

    const rows = flattenUploadedCandidates(candidateDocs);
    const userMap = new Map(users.map((user) => [user._id.toString(), user]));
    const funnel = computeRequirementFunnel(id, requirements, rows, userMap);

    if (!funnel) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found' });
    }

    res.json({ status: 'Success', funnel });
}));

app.post('/api/candidates/check-duplicate', asyncHandler(async (req, res) => {
    const { email, mobileNumber, clientId, reqId } = req.body;
    const result = await checkDuplicateCandidate({ email, mobileNumber, clientId, reqId });
    res.json({ status: 'Success', ...result });
}));

app.get('/api/requirements/:id/summary', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const requirement = await NewRequirment.findById(id).lean();
    if (!requirement) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found' });
    }

    const [candidateDocs, users] = await Promise.all([
        CandidateModel.find({ reqId: id }).lean(),
        NewUser.find({ UserType: { $in: ['User', 'TeamLead'] } }).lean(),
    ]);

    const rows = flattenUploadedCandidates(candidateDocs);
    const userMap = new Map(users.map((user) => [user._id.toString(), user]));
    const funnel = computeRequirementFunnel(id, [requirement], rows, userMap);
    const recruiterName = users.find((u) => u._id.toString() === requirement.uploadedBy)?.EmployeeName || '—';

    res.json({
        status: 'Success',
        summary: {
            regId: requirement.regId,
            client: requirement.client,
            role: requirement.role,
            positions: requirement.numberOfPositions || 1,
            experience: `${requirement.yearsExperience || '—'} - ${requirement.relevantExperience || '—'}`,
            ctc: requirement.sourceCtc,
            recruiter: recruiterName,
            requirementType: normalizeRequirementType(requirement.requirementtype),
            workMode: requirement.workMode,
            profilesShared: funnel?.profilesShared || 0,
            interviews: funnel?.interviews || 0,
            offersReleased: funnel?.offersReleased || 0,
            joined: funnel?.joined || 0,
        },
        funnel,
    });
}));

app.post('/api/clients/import', upload.none(), asyncHandler(async (req, res) => {
    const { rows = [] } = req.body;
    const parsedRows = Array.isArray(rows) ? rows : [];
    const result = await importClients(parsedRows);
    const statusCode = result.imported > 0 ? 200 : 400;
    res.status(statusCode).json(result);
}));

app.post('/api/requirements/import', upload.none(), asyncHandler(async (req, res) => {
    const { rows = [], uploadedBy = '' } = req.body;
    const parsedRows = Array.isArray(rows) ? rows : [];
    const result = await importRequirements(parsedRows, { uploadedBy });
    const statusCode = result.imported > 0 ? 200 : 400;
    res.status(statusCode).json(result);
}));

app.patch('/api/requirements/:id/requirement-type', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { requirementtype } = req.body;

    if (!isValidRequirementType(requirementtype)) {
        return res.status(400).json({
            status: 'Error',
            msg: `Invalid requirement type. Allowed: ${REQUIREMENT_TYPE_OPTIONS.join(', ')}`,
        });
    }

    const existing = await NewRequirment.findById(id);
    if (!existing) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found.' });
    }

    const nextType = normalizeRequirementType(requirementtype);
    const update = { requirementtype: nextType };
    const reopenedUploadedDate = getUploadedDateOnReopen(existing.requirementtype, nextType);
    if (reopenedUploadedDate) {
        update.uploadedDate = reopenedUploadedDate;
    }

    const requirement = await NewRequirment.findByIdAndUpdate(
        id,
        update,
        { new: true, runValidators: true }
    );

    res.json({ status: 'Success', msg: 'Requirement type updated.', requirement });
}));

app.patch('/api/requirements/:id/priority', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const actorId = req.user?.id;

    if (!actorId) {
        return res.status(401).json({ status: 'Failed', msg: 'Authentication required.' });
    }

    const actor = await NewUser.findById(actorId);
    if (!actor || !canManageRequirementPriority(actor)) {
        return res.status(403).json({ status: 'Failed', msg: 'You do not have permission to update requirement priority.' });
    }

    if (!Object.prototype.hasOwnProperty.call(req.body, 'priority')) {
        return res.status(400).json({ status: 'Error', msg: 'priority is required.' });
    }

    if (!isValidRequirementPriority(req.body.priority)) {
        return res.status(400).json({
            status: 'Error',
            msg: 'Invalid priority. Allowed: null, 1, 2, 3, 4, 5.',
        });
    }

    const normalizedPriority = normalizeRequirementPriority(req.body.priority);
    const requirement = await NewRequirment.findByIdAndUpdate(
        id,
        { priority: normalizedPriority },
        { new: true, runValidators: true }
    );

    if (!requirement) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found.' });
    }

    res.json({ status: 'Success', msg: 'Requirement priority updated.', requirement });
}));

app.put('/api/requirements/:requirementId/assigned-users/:userId/upload-status', asyncHandler(async (req, res) => {
    const { requirementId, userId } = req.params;
    const actorId = req.user?.id;

    if (!actorId) {
        return res.status(401).json({ status: 'Failed', msg: 'Authentication required.' });
    }

    if (!isValidObjectId(requirementId) || !isValidObjectId(userId)) {
        return res.status(400).json({ status: 'Error', msg: 'Invalid requirement or user ID.' });
    }

    if (!Object.prototype.hasOwnProperty.call(req.body, 'profileUploadEnabled')) {
        return res.status(400).json({ status: 'Error', msg: 'profileUploadEnabled is required.' });
    }

    const actor = await NewUser.findById(actorId);
    if (!actor) {
        return res.status(401).json({ status: 'Failed', msg: 'User not found.' });
    }

    const requirement = await NewRequirment.findById(requirementId);
    if (!requirement) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found.' });
    }

    if (!(await canUserManageUploadStatus(actor, requirement, userId))) {
        return res.status(403).json({
            status: 'Failed',
            msg: 'You do not have permission to update upload status for this user.',
        });
    }

    const enabled = Boolean(req.body.profileUploadEnabled);
    const result = await setProfileUploadEnabled(requirementId, userId, enabled);

    if (!result.ok) {
        return res.status(result.statusCode || 500).json({ status: 'Error', msg: result.message });
    }

    res.json({
        status: 'Success',
        msg: enabled
            ? 'Profile upload started for this user on this requirement.'
            : 'Profile upload stopped for this user on this requirement.',
        profileUploadEnabled: result.profileUploadEnabled,
    });
}));

// Status tracking dashboard (read-only, role-scoped)
app.get('/api/tracking/summary', asyncHandler(async (req, res) => {
    const { userId, teamLeadId, recruiterId, from, to } = req.query;
    if (!userId) {
        return res.status(400).json({ status: 'Error', msg: 'userId is required.' });
    }
    const data = await getTrackingSummary(userId, {
        teamLeadId: teamLeadId || '',
        recruiterId: recruiterId || '',
        fromDate: from || '',
        toDate: to || '',
    });
    if (data.status === 'Error') {
        return res.status(404).json(data);
    }
    res.json(data);
}));

app.get('/api/tracking/stages/:stageKey/candidates', asyncHandler(async (req, res) => {
    const { stageKey } = req.params;
    const { userId, teamLeadId, recruiterId, from, to } = req.query;
    if (!userId) {
        return res.status(400).json({ status: 'Error', msg: 'userId is required.' });
    }
    const data = await getStageCandidates(userId, stageKey, {
        teamLeadId: teamLeadId || '',
        recruiterId: recruiterId || '',
        fromDate: from || '',
        toDate: to || '',
    });
    if (data.status === 'Error') {
        const statusCode = data.msg === 'Invalid stage key.' ? 400 : 404;
        return res.status(statusCode).json(data);
    }
    res.json(data);
}));

// Phase 3 — Operational workflows
app.get('/api/admin/today-monitor', asyncHandler(async (req, res) => {
    const userId = req.query.userId;
    if (!userId) {
        return res.status(400).json({ status: 'Error', msg: 'userId is required.' });
    }
    const data = await getTodayMonitorForUser(userId);
    res.json(data);
}));

app.get('/api/teamlead/today-monitor/:userId', asyncHandler(async (req, res) => {
    const data = await getTodayMonitorForUser(req.params.userId);
    res.json(data);
}));

app.get('/api/work/today-monitor/:userId', asyncHandler(async (req, res) => {
    const data = await getTodayMonitorForUser(req.params.userId);
    res.json(data);
}));

app.get('/api/work/recruiter-log/:userId', asyncHandler(async (req, res) => {
    const { from, to } = req.query;
    const data = await getRecruiterWorkLogForUser(req.params.userId, from, to);
    if (data.status === 'Error') {
        return res.status(404).json(data);
    }
    res.json(data);
}));

app.get('/api/profiles/my-sourced', asyncHandler(async (req, res) => {
    const authenticatedUserId = req.user?.id;
    if (!authenticatedUserId) {
        return res.status(401).json({ status: 'Failed', msg: 'Authentication required.' });
    }

    const { startDate, endDate } = req.query;
    const data = await getMySourcedProfiles(authenticatedUserId, { startDate, endDate });
    if (data.status === 'Error') {
        return res.status(404).json(data);
    }
    res.json(data);
}));

app.get('/api/interviews/upcoming', asyncHandler(async (req, res) => {
    const userId = req.query.userId;
    const days = Number(req.query.days) || 7;
    if (!userId) {
        return res.status(400).json({ status: 'Error', msg: 'userId is required.' });
    }
    const data = await getUpcomingInterviewsForUser(userId, days);
    res.json(data);
}));

app.get('/api/notifications/:userId', asyncHandler(async (req, res) => {
    const data = await getNotificationsForUser(req.params.userId);
    res.json(data);
}));

app.patch('/api/notifications/:userId/:notificationId/read', asyncHandler(async (req, res) => {
    const { userId, notificationId } = req.params;
    const result = await markNotificationAsRead(notificationId, userId);
    if (!result.ok) {
        return res.status(result.statusCode || 404).json({ status: 'Error', msg: result.message });
    }
    const todayUnreadCount = await countUnreadPersistedNotifications(userId, { todayOnly: true });
    res.json({
        status: 'Success',
        alreadyRead: Boolean(result.alreadyRead),
        todayUnreadCount,
        persistedUnreadCount: todayUnreadCount,
    });
}));

app.patch('/api/notifications/:userId/read-all', asyncHandler(async (req, res) => {
    const { userId } = req.params;
    const result = await markAllNotificationsAsRead(userId);
    const todayUnreadCount = await countUnreadPersistedNotifications(userId, { todayOnly: true });
    res.json({
        status: 'Success',
        modifiedCount: result.modifiedCount,
        todayUnreadCount,
        persistedUnreadCount: todayUnreadCount,
    });
}));

app.get(
  '/api/candidates/:candidateId/documents/:documentField/:downloadName?',
  asyncHandler(async (req, res) => {
    const { candidateId, documentField } = req.params;
    const actorId = req.user?.id ? String(req.user.id) : null;
    const actorRole = req.user?.role;

    if (!actorId) {
      return res.status(401).json({ message: 'Authentication required.' });
    }

    if (!ALLOWED_DOCUMENT_FIELDS.has(documentField)) {
      return res.status(400).json({ message: 'Invalid document type.' });
    }

    const context = await loadCandidateDocumentContext(candidateId);
    if (context.error) {
      return res.status(context.error.statusCode).json({ message: context.error.message });
    }

    const allowed = await canUserAccessCandidateDocuments(actorId, actorRole, context);
    if (!allowed) {
      return res.status(403).json({ message: 'You do not have permission to view this document.' });
    }

    const resolved = resolveDocumentForDownload(context.candidate, documentField);
    if (resolved.error) {
      return res.status(resolved.error.statusCode).json({ message: resolved.error.message });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    if (String(req.query.issuePreview || '') === '1') {
      return res.json({
        previewPath: buildDocumentPreviewPath(
          candidateId,
          documentField,
          actorId,
          resolved.downloadName,
        ),
      });
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', contentDispositionInline(resolved.downloadName));
    return res.sendFile(resolved.absolutePath);
  }),
);

app.patch(
  '/api/candidates/:candidateId/documents',
  candidateDocumentUpload,
  asyncHandler(async (req, res) => {
    const { candidateId } = req.params;
    const actorId = req.user?.id ? String(req.user.id) : null;
    const actorRole = req.user?.role;

    const cleanupNewUploads = () => {
      if (req.files?.updatedResume?.[0]) {
        unlinkStoredUploadSafely(toWebUploadPath(req.files.updatedResume[0].path));
      }
      if (req.files?.ornnovaProfile?.[0]) {
        unlinkStoredUploadSafely(toWebUploadPath(req.files.ornnovaProfile[0].path));
      }
    };

    if (!actorId) {
      cleanupNewUploads();
      return res.status(401).json({ message: 'Authentication required.' });
    }

    const context = await loadCandidateDocumentContext(candidateId);
    if (context.error) {
      cleanupNewUploads();
      return res.status(context.error.statusCode).json({ message: context.error.message });
    }

    const allowed = await canUserAccessCandidateDocuments(actorId, actorRole, context);
    if (!allowed) {
      cleanupNewUploads();
      return res.status(403).json({ message: 'You do not have permission to update this profile.' });
    }

    const result = await updateCandidateDocuments(candidateId, req.files || {});
    if (result.error) {
      cleanupNewUploads();
      return res.status(result.error.statusCode).json({ message: result.error.message });
    }

    return res.status(200).json({
      message: 'Documents updated successfully ✅',
      candidate: result.candidate,
    });
  }),
);

app.patch('/api/candidates/:candidateId/schedule-interview', asyncHandler(async (req, res) => {
    const { candidateId } = req.params;
    const { interviewDate, interviewTime } = req.body;

    if (!interviewDate) {
        return res.status(400).json({ status: 'Error', msg: 'interviewDate is required.' });
    }

    const mainDoc = await CandidateModel.findOne({ 'candidates._id': candidateId });
    if (!mainDoc) {
        return res.status(404).json({ status: 'Error', msg: 'Candidate not found.' });
    }

    if (req.user?.role === 'TeamLead') {
        const teamLead = await NewUser.findById(req.user.id);
        const candidate = mainDoc.candidates.id(candidateId);
        const statusDecision = await authorizeTeamLeadProfileStatusUpdate(teamLead, {
            reqId: mainDoc.reqId,
            candidate,
            docRecruiterIds: mainDoc.recruiterId,
        });
        if (!statusDecision.ok) {
            return res.status(statusDecision.statusCode).json({ message: statusDecision.message });
        }
    }

    const candidateIndex = mainDoc.candidates.findIndex(
        (candidate) => candidate._id.toString() === candidateId
    );
    if (candidateIndex === -1) {
        return res.status(404).json({ status: 'Error', msg: 'Candidate not found in the array.' });
    }

    mainDoc.candidates[candidateIndex].interviewDate = interviewDate;
    mainDoc.candidates[candidateIndex].interviewTime = interviewTime || '';
    await mainDoc.save();

    res.json({
        status: 'Success',
        msg: 'Interview scheduled successfully.',
        candidate: mainDoc.candidates[candidateIndex],
    });
}));

app.patch('/api/requirements/:id/hold', asyncHandler(async (req, res) => {
    const { id } = req.params;
    const requirement = await NewRequirment.findByIdAndUpdate(
        id,
        { requirementtype: 'On-Hold-Internal' },
        { new: true, runValidators: true }
    );
    if (!requirement) {
        return res.status(404).json({ status: 'Error', msg: 'Requirement not found.' });
    }
    res.json({ status: 'Success', msg: 'Requirement moved to Hold.', requirement });
}));

};
