import mongoose from 'mongoose';
const schema = new mongoose.Schema({conversationId:{type:String,unique:true,index:true},userId:{type:mongoose.Schema.Types.ObjectId,ref:'User',index:true},conversationTitle:{type:String,default:'New conversation'},selectedDocumentIds:[String],messages:[{role:{type:String,enum:['user','assistant']},content:String,timestamp:{type:Date,default:Date.now},documentIds:[String],sources:[mongoose.Schema.Types.Mixed]}]},{timestamps:true});
export default mongoose.model('Chat',schema);
