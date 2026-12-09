import mongoose from 'mongoose';
const schema = new mongoose.Schema({documentId:{type:String,unique:true,index:true},userId:{type:mongoose.Schema.Types.ObjectId,ref:'User',index:true},contentHash:{type:String,index:true},originalName:String,storageKey:String,fileType:String,fileSize:Number,uploadDate:{type:Date,default:Date.now},processingStatus:{type:String,enum:['Uploaded','Processing','Indexed','Failed'],default:'Uploaded'},totalPages:Number,totalChunks:Number,errorMessage:String},{timestamps:true});
export default mongoose.model('Document',schema);
