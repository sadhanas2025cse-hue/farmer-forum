const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const http = require('http');
const socketIo = require('socket.io');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "http://localhost:3000",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use('/uploads', express.static('uploads'));

// MongoDB connection
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/farmer-forum', {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});

// User Schema
const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['farmer', 'expert'], default: 'farmer' },
  location: String,
  expertise: [String],
  createdAt: { type: Date, default: Date.now }
});

// Post Schema
const postSchema = new mongoose.Schema({
  title: { type: String, required: true },
  content: { type: String, required: true },
  category: { type: String, enum: ['pests', 'diseases', 'soil', 'general'], required: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  images: [String],
  status: { type: String, enum: ['open', 'resolved'], default: 'open' },
  priority: { type: String, enum: ['low', 'medium', 'high'], default: 'medium' },
  createdAt: { type: Date, default: Date.now }
});

// Comment Schema
const commentSchema = new mongoose.Schema({
  content: { type: String, required: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  post: { type: mongoose.Schema.Types.ObjectId, ref: 'Post', required: true },
  voiceMessage: String,
  createdAt: { type: Date, default: Date.now }
});

const User = mongoose.model('User', userSchema);
const Post = mongoose.model('Post', postSchema);
const Comment = mongoose.model('Comment', commentSchema);

// File upload configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, 'uploads/');
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + '-' + file.originalname);
  }
});
const upload = multer({ storage });

// Auth middleware
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.sendStatus(401);
  
  jwt.verify(token, process.env.JWT_SECRET || 'fallback-secret', (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
};

// Routes
// Register
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, password, role, location, expertise } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    
    const user = new User({
      name,
      email,
      password: hashedPassword,
      role,
      location,
      expertise: expertise || []
    });
    
    await user.save();
    res.status(201).json({ message: 'User registered successfully' });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Login
app.post('/api/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const user = await User.findOne({ email });
    
    if (!user || !await bcrypt.compare(password, user.password)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const token = jwt.sign(
      { userId: user._id, role: user.role },
      process.env.JWT_SECRET || 'fallback-secret',
      { expiresIn: '24h' }
    );
    
    res.json({ token, user: { id: user._id, name: user.name, role: user.role } });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Get posts
app.get('/api/posts', async (req, res) => {
  try {
    const { category, status } = req.query;
    const filter = {};
    if (category) filter.category = category;
    if (status) filter.status = status;
    
    const posts = await Post.find(filter)
      .populate('author', 'name role')
      .sort({ createdAt: -1 });
    res.json(posts);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Create post
app.post('/api/posts', authenticateToken, upload.array('images', 5), async (req, res) => {
  try {
    const { title, content, category, priority } = req.body;
    const images = req.files ? req.files.map(file => file.filename) : [];
    
    const post = new Post({
      title,
      content,
      category,
      priority,
      author: req.user.userId,
      images
    });
    
    await post.save();
    await post.populate('author', 'name role');
    
    io.emit('newPost', post);
    res.status(201).json(post);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Get comments for a post
app.get('/api/posts/:postId/comments', async (req, res) => {
  try {
    const comments = await Comment.find({ post: req.params.postId })
      .populate('author', 'name role')
      .sort({ createdAt: 1 });
    res.json(comments);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Add comment
app.post('/api/posts/:postId/comments', authenticateToken, upload.single('voiceMessage'), async (req, res) => {
  try {
    const { content } = req.body;
    const voiceMessage = req.file ? req.file.filename : null;
    
    const comment = new Comment({
      content,
      author: req.user.userId,
      post: req.params.postId,
      voiceMessage
    });
    
    await comment.save();
    await comment.populate('author', 'name role');
    
    io.emit('newComment', { postId: req.params.postId, comment });
    res.status(201).json(comment);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// AI Chat endpoint
app.post('/api/ai-chat', authenticateToken, async (req, res) => {
  try {
    const { message, language } = req.body;
    
    // Simple AI response logic (replace with actual AI service)
    const responses = {
      en: {
        pest: "For pest control, try neem oil spray or introduce beneficial insects like ladybugs.",
        disease: "Common plant diseases can be prevented with proper spacing and fungicide treatment.",
        soil: "Test your soil pH and add organic compost to improve soil health.",
        default: "I'm here to help with your farming questions. Can you provide more details?"
      },
      ta: {
        pest: "பூச்சி கட்டுப்பாட்டிற்கு வேப்ப எண்ணெய் தெளிப்பு அல்லது நன்மை செய்யும் பூச்சிகளை பயன்படுத்தவும்.",
        disease: "தாவர நோய்களை சரியான இடைவெளி மற்றும் பூஞ்சைக் கொல்லி சிகிச்சையால் தடுக்கலாம்.",
        soil: "மண்ணின் pH ஐ சோதித்து, மண்ணின் ஆரோக்கியத்தை மேம்படுத்த கரிம உரம் சேர்க்கவும்.",
        default: "உங்கள் விவசாய கேள்விகளுக்கு உதவ நான் இங்கே இருக்கிறேன். மேலும் விவரங்களை தர முடியுமா?"
      }
    };
    
    const lang = language || 'en';
    const responseSet = responses[lang];
    let aiResponse = responseSet.default;
    
    if (message.toLowerCase().includes('pest') || message.includes('பூச்சி')) {
      aiResponse = responseSet.pest;
    } else if (message.toLowerCase().includes('disease') || message.includes('நோய்')) {
      aiResponse = responseSet.disease;
    } else if (message.toLowerCase().includes('soil') || message.includes('மண்')) {
      aiResponse = responseSet.soil;
    }
    
    res.json({ response: aiResponse });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Disease detection endpoint
app.post('/api/detect-disease', authenticateToken, upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image provided' });
    }
    
    // Simulate disease detection (replace with actual ML model)
    const diseases = [
      { name: 'Leaf Blight', confidence: 0.85, severity: 'high' },
      { name: 'Powdery Mildew', confidence: 0.72, severity: 'medium' },
      { name: 'Healthy', confidence: 0.95, severity: 'low' }
    ];
    
    const detection = diseases[Math.floor(Math.random() * diseases.length)];
    
    res.json({
      image: req.file.filename,
      detection,
      recommendations: detection.name === 'Healthy' 
        ? ['Continue current care routine', 'Monitor regularly']
        : ['Apply fungicide treatment', 'Improve air circulation', 'Remove affected leaves']
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
});

// Socket.io connection
io.on('connection', (socket) => {
  console.log('User connected:', socket.id);
  
  socket.on('disconnect', () => {
    console.log('User disconnected:', socket.id);
  });
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});